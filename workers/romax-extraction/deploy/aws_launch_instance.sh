bash <<'ROMAX'
# Creates the ROMAX worker instance from AWS CloudShell. Replace __MY_IP__ and __PUBLIC_KEY__ first.
# Encrypted 40 GB disk, SSH only from one address, IMDSv2, no IAM role, termination protection.
set -euo pipefail
export AWS_PAGER="" AWS_DEFAULT_REGION=us-east-2
NAME=romax-workers
KEY=romax-workers
MY_IP='__MY_IP__'
PUBKEY='__PUBLIC_KEY__'

existing=$(aws ec2 describe-instances \
  --filters "Name=tag:Name,Values=$NAME" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text)
if [ -n "$existing" ]; then echo "Already exists: $existing. Nothing was created."; exit 1; fi

ami=$(aws ec2 describe-images --owners 099720109477 \
  --filters "Name=name,Values=ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*" "Name=state,Values=available" \
  --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)
vpc=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)

if ! aws ec2 describe-key-pairs --key-names "$KEY" >/dev/null 2>&1; then
  printf '%s' "$PUBKEY" > /tmp/romax.pub
  aws ec2 import-key-pair --key-name "$KEY" --public-key-material fileb:///tmp/romax.pub >/dev/null
fi

sg=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$NAME" "Name=vpc-id,Values=$vpc" \
  --query 'SecurityGroups[0].GroupId' --output text)
if [ "$sg" = "None" ]; then
  sg=$(aws ec2 create-security-group --group-name "$NAME" --description "ROMAX workers: SSH in, updates and HTTPS out" \
    --vpc-id "$vpc" --query GroupId --output text)
  aws ec2 authorize-security-group-ingress --group-id "$sg" --protocol tcp --port 22 --cidr "$MY_IP/32" >/dev/null
  aws ec2 revoke-security-group-egress --group-id "$sg" --ip-permissions '[{"IpProtocol":"-1","IpRanges":[{"CidrIp":"0.0.0.0/0"}]}]' >/dev/null
  for rule in tcp:443 tcp:80 tcp:53 udp:53 udp:123; do
    aws ec2 authorize-security-group-egress --group-id "$sg" --protocol "${rule%:*}" --port "${rule#*:}" --cidr 0.0.0.0/0 >/dev/null
  done
fi

id=$(aws ec2 run-instances --image-id "$ami" --instance-type m7i-flex.large --count 1 \
  --key-name "$KEY" --security-group-ids "$sg" \
  --block-device-mappings '[{"DeviceName":"/dev/sda1","Ebs":{"VolumeSize":40,"VolumeType":"gp3","Encrypted":true,"DeleteOnTermination":true}}]' \
  --metadata-options HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=1 \
  --disable-api-termination \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$NAME}]" "ResourceType=volume,Tags=[{Key=Name,Value=$NAME}]" \
  --query 'Instances[0].InstanceId' --output text)
echo "Creating $id ..."
aws ec2 wait instance-running --instance-ids "$id"

echo "instance:  $id"
echo "public_ip: $(aws ec2 describe-instances --instance-ids "$id" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"
echo "encrypted: $(aws ec2 describe-volumes --filters "Name=attachment.instance-id,Values=$id" --query 'Volumes[0].Encrypted' --output text)"
echo "ssh_from:  $MY_IP/32"
ROMAX
