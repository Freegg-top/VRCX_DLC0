import { describe, expect, it, vi } from 'vitest';

import { accountPresenceLine } from './accountPresenceLine';

const t = ((key: string) => `t:${key}`) as unknown as Parameters<
    typeof accountPresenceLine
>[0];

function presence(overrides: Record<string, unknown> = {}) {
    return {
        ownerUserId: 'usr_a',
        state: 'online',
        statusDescription: '',
        location: '',
        worldId: null,
        worldName: null,
        ...overrides
    } as Parameters<typeof accountPresenceLine>[1];
}

describe('accountPresenceLine', () => {
    it('presence 缺失返回 null（调用方回退同步态文案）', () => {
        expect(accountPresenceLine(t, null)).toBeNull();
        expect(accountPresenceLine(t, undefined)).toBeNull();
    });

    it('只有三态时显示在线文案，不带地点', () => {
        expect(accountPresenceLine(t, presence())).toBe(
            't:accounts.aggregate.presence.online'
        );
    });

    it('真实实例位置拼进副行', () => {
        expect(
            accountPresenceLine(t, presence({ location: 'wrld_a:12345' }))
        ).toBe('t:accounts.aggregate.presence.online · wrld_a:12345');
    });

    it('非实例位置（offline / offline:offline / traveling / private）不当地点显示', () => {
        for (const location of [
            'offline',
            'offline:offline',
            'traveling',
            'traveling:traveling',
            'private',
            'private:private'
        ]) {
            expect(accountPresenceLine(t, presence({ location }))).toBe(
                't:accounts.aggregate.presence.online'
            );
        }
    });

    it('worldName 优先于原始位置', () => {
        expect(
            accountPresenceLine(
                t,
                presence({ location: 'wrld_a:1', worldName: '咖啡厅' })
            )
        ).toBe('t:accounts.aggregate.presence.online · 咖啡厅');
    });

    it('状态描述优先于三态文案', () => {
        expect(
            accountPresenceLine(t, presence({ statusDescription: '睡觉ing' }))
        ).toBe('睡觉ing');
    });
});
