import {
    commands,
    type SelfProfileBioHistoryRow
} from '@/platform/tauri/bindings';

/** 后端把 limit 夹在 1..=200；资料页只看最近的变更，默认取 50 条。 */
const DEFAULT_BIO_HISTORY_LIMIT = 50;

/**
 * 自身简介的变更历史（按 owner 账号分表），后端按时间倒序返回。
 * 不做缓存：资料页打开时读一次即可，历史只有在自己改简介时才会变。
 */
async function getSelfProfileBioHistory(
    ownerUserId: string,
    limit = DEFAULT_BIO_HISTORY_LIMIT
): Promise<SelfProfileBioHistoryRow[]> {
    return commands.appSelfProfileBioHistory(ownerUserId.trim(), limit);
}

const selfProfileRepository = Object.freeze({
    getSelfProfileBioHistory
});

export default selfProfileRepository;
