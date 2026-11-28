import { execSync } from 'child_process';
import fs from 'fs';

const candidates = [
  'C:\\Users\\mrchi\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe',
  'C:\\platform-tools\\adb.exe'
];

let adb = candidates.find(p => fs.existsSync(p));
if (!adb) {
  console.error("ADB not found");
  process.exit(1);
}

console.log("ADB path:", adb);
console.log("Devices:\n", execSync(`"${adb}" devices -l`).toString());
console.log("Model:\n", execSync(`"${adb}" -s ZA2235ZZRN shell getprop ro.product.model`).toString());
console.log("Size:\n", execSync(`"${adb}" -s ZA2235ZZRN shell wm size`).toString());
