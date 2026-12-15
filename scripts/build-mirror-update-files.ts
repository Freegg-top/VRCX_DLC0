import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 生成「服务器源」用的更新文件，发布到我们自己的镜像目录（`s3.freegg.top/vrcx/`）：
 *
 * - `manifests/<version>/latest_windows.json` —— 与 GitHub Release 上那份同构的更新清单，
 *   只是下载地址指向镜像（国内直连 GitHub 不稳时走这条）。
 * - `dlc0-releases.json` —— 与 GitHub Releases API 同构的发行目录（老版 VRCX-DLC 的
 *   服务器源就是这个形状），应用用同一套解析器消费。
 * - `latest_windows.json` —— 根目录一份，指向最新版本（等价于 GitHub 的
 *   `releases/latest/download/latest_windows.json`）。
 *
 * 签名仍用打包时产出的 `.sig`（与 GitHub 那份逐字一致），所以两条渠道装出来是同一个包。
 *
 * 用法：
 *   node scripts/build-mirror-update-files.ts \
 *       --releases-json <gh api 导出的 releases 数组> \
 *       --out-dir <输出目录> [--sig-dir target/release/bundle/nsis] \
 *       [--mirror-base https://s3.freegg.top/vrcx] [--notes-file <当前版本说明>] \
 *       [--current-version 2.38.0]
 */

const DEFAULT_MIRROR_BASE = 'https://s3.freegg.top/vrcx';
const DEFAULT_TARGET = 'windows-x86_64-stable';
const DEFAULT_SIG_DIR = 'target/release/bundle/nsis';
const INSTALLER_SUFFIX = '_x64-setup.exe';
const MANIFEST_ASSET_NAME = 'latest_windows.json';
/** 与 crates/application/src/profile/app_update/release.rs 的 DLC0_TAG_SUFFIX 保持一致。 */
const DLC0_TAG_SUFFIX = '-dlc0';

type GitHubAsset = {
    name?: string;
    state?: string;
    browser_download_url?: string;
    size?: number;
    digest?: string;
};

type GitHubRelease = {
    tag_name?: string;
    name?: string;
    html_url?: string;
    published_at?: string;
    body?: string;
    prerelease?: boolean;
    assets?: GitHubAsset[];
};

type UpdaterPlatform = {
    signature: string;
    url: string;
};

type UpdaterManifest = {
    version: string;
    notes: string;
    pub_date: string;
    platforms: Record<string, UpdaterPlatform>;
};

type CatalogAsset = {
    name: string;
    state: 'uploaded';
    content_type: string;
    browser_download_url: string;
    digest?: string;
    size?: number;
};

type CatalogRelease = {
    name: string;
    tag_name: string;
    html_url: string;
    published_at: string;
    body: string;
    prerelease: boolean;
    assets: CatalogAsset[];
};

function readArg(argName: string, fallback = ''): string {
    const prefix = `--${argName}=`;
    const inline = process.argv.find((arg) => arg.startsWith(prefix));
    if (inline) {
        return inline.slice(prefix.length);
    }

    const index = process.argv.indexOf(`--${argName}`);
    if (index >= 0 && index + 1 < process.argv.length) {
        return process.argv[index + 1];
    }

    return fallback;
}

function requireArg(argName: string): string {
    const value = readArg(argName).trim();
    if (!value) {
        throw new Error(`Missing required argument: --${argName}`);
    }
    return value;
}

/** `v2.38.0` / `v2.37.0-dlc0` / `2.38.0` → `2.38.0`；认不出来返回 null。 */
export function canonicalVersionFromTag(tag: string): string | null {
    const trimmed = tag.trim();
    if (!trimmed) {
        return null;
    }
    const withoutPrefix = trimmed.replace(/^v/i, '');
    const withoutSuffix = withoutPrefix.endsWith(DLC0_TAG_SUFFIX)
        ? withoutPrefix.slice(0, -DLC0_TAG_SUFFIX.length)
        : withoutPrefix;
    return /^\d+\.\d+\.\d+$/.test(withoutSuffix) ? withoutSuffix : null;
}

export function installerAssetName(
    release: GitHubRelease,
    version: string
): string | null {
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const exact = assets.find(
        (asset) => asset.name === `VRCX_DLC0_${version}${INSTALLER_SUFFIX}`
    );
    if (exact?.name) {
        return exact.name;
    }
    const fallback = assets.find((asset) =>
        String(asset.name || '').endsWith(INSTALLER_SUFFIX)
    );
    return fallback?.name ?? null;
}

function joinUrl(base: string, ...segments: string[]): string {
    const trimmedBase = base.replace(/\/+$/, '');
    return [
        trimmedBase,
        ...segments.map((segment) => segment.replace(/^\/+/, ''))
    ].join('/');
}

function readSignature(sigDir: string, assetName: string): string | null {
    const sigPath = path.join(sigDir, `${assetName}.sig`);
    if (!fs.existsSync(sigPath)) {
        return null;
    }
    const signature = fs.readFileSync(sigPath, 'utf8').trim();
    return signature || null;
}

function contentTypeForAsset(name: string): string {
    return name.endsWith('.json')
        ? 'application/json'
        : 'application/x-msdownload';
}

export type MirrorBuildOptions = {
    releases: GitHubRelease[];
    sigDir: string;
    mirrorBase: string;
    target: string;
    currentVersion?: string;
    notesFile?: string;
    /** 返回 false 表示镜像上没有这个文件（不写进目录，避免给出 404 链接）。 */
    isMirrored?: (url: string) => Promise<boolean>;
};

export type MirrorBuildResult = {
    manifests: Array<{
        version: string;
        relativePath: string;
        manifest: UpdaterManifest;
    }>;
    catalog: CatalogRelease[];
    skipped: Array<{ tag: string; reason: string }>;
};

/**
 * 纯函数：给定 GitHub 发行列表与本地 `.sig`，产出镜像要发布的清单与目录。
 * 认不出版本号 / 找不到安装包 / 没有本地签名的发行版会被跳过（仍然写进目录，
 * 只是不带清单资产 = 不可安装，仅用于展示更新日志）。
 */
export async function buildMirrorUpdateFiles(
    options: MirrorBuildOptions
): Promise<MirrorBuildResult> {
    const {
        releases,
        sigDir,
        mirrorBase,
        target,
        currentVersion,
        notesFile,
        isMirrored
    } = options;

    const notesOverride =
        notesFile && fs.existsSync(notesFile)
            ? fs.readFileSync(notesFile, 'utf8').trim()
            : '';

    const manifests: MirrorBuildResult['manifests'] = [];
    const catalog: CatalogRelease[] = [];
    const skipped: MirrorBuildResult['skipped'] = [];

    for (const release of releases) {
        const tag = String(release.tag_name || '').trim();
        const version = canonicalVersionFromTag(tag);
        if (!version) {
            skipped.push({ tag, reason: 'unrecognized version tag' });
            continue;
        }

        const assets: CatalogAsset[] = [];
        const installerName = installerAssetName(release, version);
        const githubInstaller = (release.assets || []).find(
            (asset) => asset.name === installerName
        );

        let mirrored = false;
        if (installerName) {
            const installerUrl = joinUrl(mirrorBase, installerName);
            mirrored = isMirrored ? await isMirrored(installerUrl) : true;
            if (mirrored) {
                assets.push({
                    name: installerName,
                    state: 'uploaded',
                    content_type: contentTypeForAsset(installerName),
                    browser_download_url: installerUrl,
                    ...(githubInstaller?.digest
                        ? { digest: githubInstaller.digest }
                        : {}),
                    ...(typeof githubInstaller?.size === 'number'
                        ? { size: githubInstaller.size }
                        : {})
                });
            } else {
                skipped.push({ tag, reason: 'installer not on mirror' });
            }
        } else {
            skipped.push({ tag, reason: 'installer asset not found' });
        }

        const signature =
            installerName && mirrored
                ? readSignature(sigDir, installerName)
                : null;
        if (installerName && mirrored && signature) {
            const manifest: UpdaterManifest = {
                version,
                notes:
                    currentVersion &&
                    version === currentVersion &&
                    notesOverride
                        ? notesOverride
                        : String(release.body || '').trim(),
                pub_date: String(release.published_at || '').trim(),
                platforms: {
                    [target]: {
                        signature,
                        url: joinUrl(mirrorBase, installerName)
                    }
                }
            };
            manifests.push({
                version,
                relativePath: path.posix.join(
                    'manifests',
                    version,
                    MANIFEST_ASSET_NAME
                ),
                manifest
            });
            assets.push({
                name: MANIFEST_ASSET_NAME,
                state: 'uploaded',
                content_type: contentTypeForAsset(MANIFEST_ASSET_NAME),
                browser_download_url: joinUrl(
                    mirrorBase,
                    'manifests',
                    version,
                    MANIFEST_ASSET_NAME
                )
            });
        } else if (mirrored) {
            skipped.push({ tag, reason: 'local .sig not found' });
        }

        catalog.push({
            name: String(release.name || '').trim() || `VRCX_DLC0 ${version}`,
            tag_name: tag,
            html_url: String(release.html_url || '').trim(),
            published_at: String(release.published_at || '').trim(),
            body: String(release.body || ''),
            prerelease: Boolean(release.prerelease),
            assets
        });
    }

    return { manifests, catalog, skipped };
}

async function isMirroredUrl(url: string): Promise<boolean> {
    try {
        const response = await fetch(url, {
            method: 'HEAD',
            signal: AbortSignal.timeout(15_000)
        });
        return response.ok;
    } catch {
        return false;
    }
}

async function main(): Promise<void> {
    const releasesJsonPath = requireArg('releases-json');
    const outDir = requireArg('out-dir');
    const sigDir = readArg('sig-dir', DEFAULT_SIG_DIR);
    const mirrorBase = readArg('mirror-base', DEFAULT_MIRROR_BASE);
    const target = readArg('target', DEFAULT_TARGET);
    const currentVersion = readArg('current-version').trim();
    const notesFile = readArg('notes-file').trim();
    const verifyMirror = readArg('verify-mirror', '1') !== '0';

    const parsed: unknown = JSON.parse(
        fs.readFileSync(releasesJsonPath, 'utf8')
    );
    if (!Array.isArray(parsed)) {
        throw new Error('releases-json must contain a GitHub releases array');
    }

    const result = await buildMirrorUpdateFiles({
        releases: parsed as GitHubRelease[],
        sigDir,
        mirrorBase,
        target,
        currentVersion: currentVersion || undefined,
        notesFile: notesFile || undefined,
        isMirrored: verifyMirror ? isMirroredUrl : undefined
    });

    for (const entry of result.manifests) {
        const target_path = path.join(outDir, entry.relativePath);
        fs.mkdirSync(path.dirname(target_path), { recursive: true });
        fs.writeFileSync(
            target_path,
            `${JSON.stringify(entry.manifest, null, 4)}\n`
        );
    }

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
        path.join(outDir, 'dlc0-releases.json'),
        `${JSON.stringify(result.catalog, null, 4)}\n`
    );

    const newest = result.manifests[0];
    if (newest) {
        fs.writeFileSync(
            path.join(outDir, MANIFEST_ASSET_NAME),
            `${JSON.stringify(newest.manifest, null, 4)}\n`
        );
    }

    console.log(
        JSON.stringify(
            {
                outDir,
                manifests: result.manifests.map((entry) => entry.relativePath),
                catalogEntries: result.catalog.length,
                skipped: result.skipped
            },
            null,
            2
        )
    );
}

if (
    process.argv[1] &&
    import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
    main().catch((error: unknown) => {
        console.error(error);
        process.exitCode = 1;
    });
}

export type { CatalogRelease, GitHubRelease, UpdaterManifest };
