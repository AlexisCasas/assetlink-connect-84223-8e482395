"""Tests of the integrated rehearsal's configuration and SQL. No network, no secrets."""
import base64
import json
import os
import stat
import tempfile
import unittest

import capacity_guard
import integrado_setup as s
import service_config

REF = "qwertyuiopasdfghjklz"
IMAGES = {k: "sha256:" + str(i) * 64 for i, k in enumerate(("txt", "docx", "pdf", "xlsx"), 1)}
UIDS = {"scanner": 991, "worker": 992, "box": 993, "clamd": 994, "clamdgid": 995}


def jwt(role):
    part = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    return "%s.%s.sig" % (part({"alg": "HS256"}), part({"role": role, "ref": REF}))


ANON = jwt("anon")


def made(**more):
    ids = s.new_identities()
    kwargs = dict(ref=REF, api_url="https://%s.supabase.co" % REF, anon=ANON, uids=UIDS, images=IMAGES)
    kwargs.update(more)
    return ids, s.build_envs(ids, **kwargs)


class Environments(unittest.TestCase):
    def test_valid_files_pass_the_services_own_checks(self):
        ids, files = made()
        self.assertEqual(set(files), {"scanner.env", "worker.env", "box.env"})
        scanner, worker, box = (s.parse(files[n]) for n in ("scanner.env", "worker.env", "box.env"))
        self.assertEqual(scanner["ROMAX_SCANNER_SIGNING_KEY"], ids["signing_key"])
        self.assertEqual(worker["ROMAX_READER_EMAIL"], ids["reader"]["email"])
        self.assertEqual(box["ROMAX_CONTAINER_CLI"], "podman")
        self.assertEqual(box["ROMAX_READER_IMAGE_XLSX"], IMAGES["xlsx"])

    def test_each_file_holds_only_its_own_secrets(self):
        ids, files = made()
        self.assertNotIn(ids["signing_key"], files["worker.env"] + files["box.env"])
        self.assertNotIn(ids["worker"]["password"], files["scanner.env"] + files["box.env"])
        self.assertNotIn(ids["reader"]["password"], files["scanner.env"] + files["box.env"])
        self.assertNotIn(ids["scanner"]["password"], files["worker.env"] + files["box.env"])
        for name in ("owner_a", "owner_b"):
            self.assertNotIn(ids[name]["password"], "".join(files.values()))
        self.assertNotIn("ROMAX_CLAMD_SOCKET", s.parse(files["worker.env"]))
        self.assertFalse([k for k in s.parse(files["box.env"]) if k.startswith("ROMAX_API")])

    def test_identities_are_fresh_and_roles_are_the_three_api_roles(self):
        a, b = s.new_identities(), s.new_identities()
        self.assertEqual([a[k]["role"] for k in ("scanner", "worker", "reader")], ["romax_scan_api", "romax_work_api", "romax_reader"])
        self.assertNotEqual(a["signing_key"], b["signing_key"])
        self.assertEqual(len(a["signing_key"]), 64)
        self.assertEqual(len({a[k]["password"] for k in ("scanner", "worker", "reader", "owner_a", "owner_b")}), 5)
        self.assertTrue(all(len(a[k]["password"]) >= 32 for k in ("scanner", "worker", "reader")))

    def test_refuses_production_and_administrator_keys_and_a_foreign_project(self):
        with self.assertRaises(service_config.ConfigError):
            made(ref="hplchnsseylngjopgbtl", api_url="https://hplchnsseylngjopgbtl.supabase.co")
        with self.assertRaises(service_config.ConfigError):
            made(anon=jwt("service_role"))
        with self.assertRaises(service_config.ConfigError):
            made(api_url="https://zzzzzzzzzzzzzzzzzzzz.supabase.co")
        with self.assertRaises(service_config.ConfigError):
            made(anon=ANON.replace(ANON.split(".")[1], base64.urlsafe_b64encode(json.dumps({"role": "anon", "ref": "zzzzzzzzzzzzzzzzzzzz"}).encode()).rstrip(b"=").decode()))

    def test_refuses_a_placeholder_and_a_missing_account(self):
        with self.assertRaises(s.SetupError):
            made(images=dict(IMAGES, txt="sha256:" + "0" * 64))
        with self.assertRaises(s.SetupError):
            made(uids=dict(UIDS, worker=0))
        with self.assertRaises(s.SetupError):
            made(uids={k: v for k, v in UIDS.items() if k != "box"})

    def test_guard_thresholds_are_valid_and_explicit(self):
        _, files = made()
        limits = capacity_guard.limits_from_env(s.parse(files["worker.env"]))
        self.assertEqual((limits["cpu_psi_max"], limits["steal_max"], limits["mem_min_mib"]), (50, 25, 3000))

    def test_thresholds_can_be_replaced_after_the_measurement(self):
        _, files = made(guard=dict(s.GUARD, ROMAX_GUARD_STEAL_MAX="30"))
        self.assertEqual(s.parse(files["worker.env"])["ROMAX_GUARD_STEAL_MAX"], "30")

    @unittest.skipIf(os.name == "nt", "POSIX modes")
    def test_private_files_are_mode_600(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "x", "a.env")
            s.write_private(path, "k=v\n")
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)


def world():
    people = {"owner_a": "11111111-1111-4111-8111-111111111111", "owner_b": "22222222-2222-4222-8222-222222222222"}
    return s.new_world(people, {"xlsx_a": ("a", "a" * 64, 100, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
                                "txt_a": ("a", "b" * 64, 50, "text/plain"), "txt_b": ("b", "c" * 64, 40, "text/plain")})


class Sql(unittest.TestCase):
    def test_provision_marks_the_test_project_and_creates_both_companies(self):
        w = world()
        sql = s.provision_sql(w, "ab" * 32, REF)
        self.assertIn("test_marker(project_ref) VALUES ('%s')" % REF, sql)
        self.assertIn("decode('%s','hex')" % ("ab" * 32), sql)
        self.assertEqual(sql.count("INSERT INTO public.organizations"), 2)
        self.assertEqual(sql.count("INSERT INTO public.romax_opportunity_attachments"), 3)
        self.assertEqual(sql.count("romax_extract_private.reading_switch"), 2)
        self.assertIn("VALUES ('%s',false)" % w["orgs"]["b"]["org"], sql)  # company B stays switched off
        self.assertNotIn("document_authorizations", sql)  # reading is closed until a person opens a window
        self.assertTrue(sql.startswith("-- ") and "BEGIN;" in sql and sql.rstrip().endswith("COMMIT;"))

    def test_provision_refuses_production_and_malformed_values(self):
        w = world()
        with self.assertRaises(s.SetupError):
            s.provision_sql(w, "ab" * 32, "hplchnsseylngjopgbtl")
        with self.assertRaises(s.SetupError):
            s.provision_sql(w, "xyz", REF)
        w["docs"]["txt_a"]["doc"] = "x'; DROP TABLE y; --"
        with self.assertRaises(s.SetupError):
            s.provision_sql(w, "ab" * 32, REF)

    def test_one_authorization_at_a_time_and_short(self):
        w = world()
        sql = s.authorization_sql(w, "xlsx_a")
        self.assertLess(sql.index("revoked_at=now()"), sql.index("INSERT INTO romax_extract_private.document_authorizations"))
        self.assertIn(w["docs"]["xlsx_a"]["hash"], sql)
        self.assertNotIn(w["docs"]["txt_b"]["hash"], sql)
        self.assertIn("interval '2 hours'", sql)
        with self.assertRaises(s.SetupError):
            s.authorization_sql(w, "xlsx_a", hours=5)

    def test_object_path_matches_what_the_application_uses(self):
        w = world()
        d = w["docs"]["txt_a"]
        o = w["orgs"]["a"]
        self.assertEqual(s.object_path(w, "txt_a"), "quarantine/%s/%s/%s/%s" % (o["org"], o["op"], d["doc"], d["attempt"]))


class OperatorKeysTests(unittest.TestCase):
    """EC2 incident: operador.env held the example texts and `credenciales` passed. The keys must be real, of the right role, of this project."""

    def env(self, **more):
        base = {"OPERADOR_ANON_KEY": jwt("anon"), "OPERADOR_SERVICE_KEY": jwt("service_role")}
        base.update(more)
        return base

    def test_real_shaped_keys_pass(self):
        s.check_operator_keys(self.env(), REF)

    def test_example_texts_and_labels_are_refused_without_echoing_them(self):
        for text in ("<anon key>", "tu-clave-anon-aqui", "eyJhbGciOi.example", "a" * 36, "b" * 44, "", "x.y.z", "a.b.c.d"):
            with self.assertRaises(s.SetupError) as raised:
                s.check_operator_keys(self.env(OPERADOR_ANON_KEY=text), REF)
            self.assertNotIn(text or "\0", str(raised.exception).replace("OPERADOR_ANON_KEY", ""))

    def test_swapped_same_or_foreign_keys_are_refused(self):
        with self.assertRaises(s.SetupError):
            s.check_operator_keys(self.env(OPERADOR_ANON_KEY=jwt("service_role"), OPERADOR_SERVICE_KEY=jwt("anon")), REF)
        with self.assertRaises(s.SetupError):
            s.check_operator_keys(self.env(OPERADOR_SERVICE_KEY=jwt("anon")), REF)
        with self.assertRaises(s.SetupError):
            s.check_operator_keys(self.env(), "abcdefghijklmnopqrst")

    def test_a_service_key_is_never_accepted_as_the_public_one(self):
        with self.assertRaises(s.SetupError):
            s.check_operator_keys(self.env(OPERADOR_ANON_KEY=jwt("service_role")), REF)


if __name__ == "__main__":
    unittest.main()
