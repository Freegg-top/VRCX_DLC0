/**
 * 账号绑定页面的「取数账号」——原址，现在转发到共享实现。
 *
 * 第 3 波的「好友的世界」与「共同好友」两个页面把实现放在这里；第 4 波起账号绑定页面
 * 变多（探索实例 / 世界 / 收藏 / 模型 / 商城 / 物品栏），实现上移到
 * `components/accounts/mobileAccountBoundOwner.ts`（多了一份命令式读取
 * `readMobileAccountBoundOwner`），这里保持原有导出名不变，既有页面与测试零改动。
 *
 * 口径说明见共享实现里的文档：聚合态锁定且控制器不发命令；聚焦态总是显式传聚焦账号；
 * 单账号走主会话原路径。
 */
export {
    resolveMobileAccountBoundOwner,
    type MobileAccountBoundOwner,
    type ResolveMobileAccountBoundOwnerInput
} from '../accounts/mobileAccountBoundOwner';
