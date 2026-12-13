import { describe, expect, it } from 'vitest';

import { resolveMobileAccountBoundOwner } from './accountBoundScope';

/**
 * 账号绑定页面的取数账号：单账号不传范围、聚焦显式传聚焦账号、聚合态整页不可用。
 */
describe('resolveMobileAccountBoundOwner', () => {
    it('单账号：不传 ownerUserIds、不切身份', () => {
        expect(
            resolveMobileAccountBoundOwner({
                mode: 'single',
                focusedUserId: null,
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'single',
            ownerUserId: 'usr_self',
            ownerUserIds: null,
            actingUserId: null,
            locked: false
        });
    });

    it('单账号时忽略 store 里残留的聚焦账号', () => {
        const owner = resolveMobileAccountBoundOwner({
            mode: 'single',
            focusedUserId: 'usr_other',
            activeUserId: 'usr_self'
        });
        expect(owner.ownerUserId).toBe('usr_self');
        expect(owner.ownerUserIds).toBeNull();
        expect(owner.actingUserId).toBeNull();
    });

    it('聚焦副号：范围与动作身份都指向聚焦账号', () => {
        expect(
            resolveMobileAccountBoundOwner({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'focused',
            ownerUserId: 'usr_other',
            ownerUserIds: ['usr_other'],
            actingUserId: 'usr_other',
            locked: false
        });
    });

    it('聚焦活跃账号自己：范围仍显式传，动作身份走主会话', () => {
        expect(
            resolveMobileAccountBoundOwner({
                mode: 'focused',
                focusedUserId: 'usr_self',
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'focused',
            ownerUserId: 'usr_self',
            ownerUserIds: ['usr_self'],
            actingUserId: null,
            locked: false
        });
    });

    it('聚焦态没有聚焦账号时回退活跃账号', () => {
        const owner = resolveMobileAccountBoundOwner({
            mode: 'focused',
            focusedUserId: '   ',
            activeUserId: 'usr_self'
        });
        expect(owner.ownerUserId).toBe('usr_self');
        expect(owner.ownerUserIds).toEqual(['usr_self']);
        expect(owner.actingUserId).toBeNull();
    });

    it('聚合态：整页锁定，不给任何取数账号', () => {
        expect(
            resolveMobileAccountBoundOwner({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'aggregate',
            ownerUserId: '',
            ownerUserIds: null,
            actingUserId: null,
            locked: true
        });
    });

    it('未登录：没有取数账号（控制器据此不发命令）', () => {
        const owner = resolveMobileAccountBoundOwner({
            mode: 'single',
            focusedUserId: null,
            activeUserId: null
        });
        expect(owner.ownerUserId).toBe('');
        expect(owner.ownerUserIds).toBeNull();
        expect(owner.locked).toBe(false);
    });
});
