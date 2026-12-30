import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'../..');
process.chdir(root);
export default defineConfig({root,plugins:[react()],server:{host:'127.0.0.1',port:5199,strictPort:true,fs:{strict:false}},
 resolve:{alias:[{find:'@',replacement:path.resolve(root,'src')}]}});
