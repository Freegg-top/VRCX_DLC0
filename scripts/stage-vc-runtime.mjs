// 打包前把 VC++ 运行库 DLL 暂存进 src-tauri/resources/vc-runtime/（不进仓库）。
//
// 与老版 package-custom.ps1 同一口径（2026-11-19 实测定案）：全新机器没装 VC++
// redist 时程序会「双击无反应」；程序目录内的同名 DLL 优先于系统目录加载，所以
// 随包分发最省事——不用在别人机器上装 redist。
//
// 用法：node scripts/stage-vc-runtime.mjs   （缺哪个跳过哪个并警告）
import fs from 'node:fs';
import path from 'node:path';

const DLLS = [
    'vcruntime140.dll',
    'vcruntime140_1.dll',
    'msvcp140.dll',
    'msvcp140_1.dll',
    'msvcp140_2.dll',
    'msvcp140_atomic_wait.dll',
    'msvcp140_codecvt_ids.dll'
];

const systemRoot = process.env.SystemRoot || 'C:\\Windows';
const source = path.join(systemRoot, 'System32');
const target = path.join(
    import.meta.dirname,
    '..',
    'src-tauri',
    'resources',
    'vc-runtime'
);

fs.mkdirSync(target, { recursive: true });
let copied = 0;
for (const dll of DLLS) {
    const from = path.join(source, dll);
    if (!fs.existsSync(from)) {
        console.warn(`System32 缺少 ${dll}，本次包未包含它`);
        continue;
    }
    fs.copyFileSync(from, path.join(target, dll));
    copied += 1;
}
console.log(`staged ${copied}/${DLLS.length} VC runtime DLLs into ${target}`);
