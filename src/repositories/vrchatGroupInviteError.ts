import { isVrchatRequestError } from './vrchatRequest';

/**
 * VRChat 在「对方已经是群组成员」时回的 400 文案。
 *
 * 开头是被邀请人的显示名（也有 `User xxx` 开头的写法），所以不能要求固定前缀；
 * 结尾的句点可能是普通的 `.`，也可能是相似字符 `․`（U+2024），有没有都认。
 */
const ALREADY_GROUP_MEMBER_PATTERN =
    /is already a member of (this|the) group\s*[.。․]?$/i;

/**
 * 这个错误是不是「对方已经是群组成员」。
 *
 * 这种邀请根本没发出去、也不该当成失败：各入口要给出本地化提示，
 * 而不是把 VRChat 的英文原话直接摆给用户看。
 */
export function isAlreadyGroupMemberError(error: unknown): boolean {
    return Boolean(
        isVrchatRequestError(error) &&
        error.status === 400 &&
        ALREADY_GROUP_MEMBER_PATTERN.test(error.message.trim())
    );
}
