// 旧的「一起听 / 一起看」入口界面已经替换成频道外壳：文件删掉了，也没有任何源码再引用它们。
// （会话层的旧文件 `partyService.ts` 等按计划留到整合阶段再删，这里只检查界面入口。）
//
// 直接在 Node 里读源码文件（`nodeBuiltins.d.ts` 里有这几个内置模块的最小声明）。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PARTY_DIR = join(SRC_ROOT, 'features', 'party');
const THIS_FILE = fileURLToPath(import.meta.url);

const REMOVED_FILES = [
    'PartyEntryButton.tsx',
    'PartyPanel.tsx',
    'PartyRoomView.tsx',
    'PartyLobby.tsx',
    'PartyOnlineFriends.tsx',
    'usePartyFriends.ts',
    'partyAvatar.ts',
    'PartyHost.tsx',
    'PartyHost.test.tsx',
    'PartyPanel.test.tsx',
    'partyAvatar.test.ts'
];

const REMOVED_MODULES = [
    'PartyEntryButton',
    'PartyPanel',
    'PartyRoomView',
    'PartyLobby',
    'PartyOnlineFriends',
    'usePartyFriends',
    'partyAvatar',
    'PartyHost'
];

const IMPORT_PATTERN = new RegExp(
    `(?:from|import)\\s*\\(?\\s*['"][^'"]*(?:${REMOVED_MODULES.join('|')})(?:\\.[a-z]+)?['"]`
);

function* walk(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            yield* walk(path);
            continue;
        }
        if (/\.(ts|tsx)$/.test(name)) {
            yield path;
        }
    }
}

describe('旧的「一起听 / 一起看」入口', () => {
    it('界面文件与它们的测试已经删除', () => {
        const left = REMOVED_FILES.filter((name) =>
            existsSync(join(PARTY_DIR, name))
        );
        expect(left).toEqual([]);
    });

    it('没有任何源码再 import 它们', () => {
        const offenders: string[] = [];
        for (const path of walk(SRC_ROOT)) {
            if (path === THIS_FILE) {
                continue;
            }
            const source = readFileSync(path, 'utf8');
            if (IMPORT_PATTERN.test(source)) {
                offenders.push(path.slice(SRC_ROOT.length).replace(/\\/g, '/'));
            }
        }
        expect(offenders).toEqual([]);
    });

    it('party/index.ts 导出的是频道的新入口', () => {
        const source = readFileSync(join(PARTY_DIR, 'index.ts'), 'utf8');

        expect(source).toContain("'./ChannelHost'");
        expect(source).toContain("'./TitleBarChannelCapsule'");
        expect(source).toContain("'./channel/channelController'");
        expect(source).toContain("'./channel/channelStore'");
        // 旧的编排层 / 适配器不再从这里导出。
        expect(source).not.toMatch(
            /from\s+['"]\.\/(?:partyService|partyStore|partyTypes|watchPlayerAdapter|PartyHost)['"]/
        );
    });
});
