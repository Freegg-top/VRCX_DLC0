function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replaceAll(/&/g, '&amp;')
        .replaceAll(/</g, '&lt;')
        .replaceAll(/>/g, '&gt;')
        .replaceAll(/"/g, '&quot;')
        .replaceAll(/'/g, '&#039;')
        .replaceAll(/\n/g, '<br>');
}

/**
 * 词元切分正则：转义代码（`&lt;` `&amp;` `&#039;`……）、`<br>`、连续空白各自单独成元，
 * 字母数字连成一个词。
 *
 * 转义代码必须整体成元：从中间切开（`&` + `lt` + `;`）后，新旧两个符号的差异会把
 * 半截代码包进标记里，页面上显示成 `&ltgt;` 这样的乱码。
 *
 * 汉字 / 假名 / 谚文也属于 `\p{L}`，但它们不用空格分词：按词切会把整句当成一个词，
 * 改一个字就把整句标红标绿。所以命中字母数字串之后还要用 `CJK_PATTERN` 逐字拆开。
 */
const TOKEN_PATTERN =
    /&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+);|<br>|\s+|[\p{L}\p{N}]+/gu;
/** 中日韩文字：逐字成元，其余字母数字仍然连成词。 */
const CJK_PATTERN =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WHITESPACE_TOKEN_PATTERN = /^\s+$/;

/**
 * 一段范围里新旧词元数相乘超过这个值，就不再细找最长匹配：整段标红 + 标绿。
 *
 * 结果仍然可用（标出来的都是原文里真实存在的文本，只是把整段都算成改动），粒度粗一些；
 * 长简介里真正改动的部分通常不大，先剥掉公共前后缀之后很少撞到这个上限。
 */
const MAX_FINE_DIFF_PAIRS = 1_000_000;
/**
 * 找最长匹配时允许的比较次数（整次调用共享）。
 *
 * 字符级词元下遇到「整段都是同一个字」的极端输入，最长匹配会退化成 O(n²·m)；
 * 预算用完就停手，剩下的范围整段标红标绿，调用不会卡死。
 */
const MAX_MATCH_WORK = 4_000_000;

/**
 * 把字母数字串切成词元：不含中日韩文字就整串一个词，混排时汉字 / 假名 / 谚文逐字成元。
 */
function pushWordTokens(tokens: string[], run: string): void {
    if (!CJK_PATTERN.test(run)) {
        tokens.push(run);
        return;
    }

    let buffer = '';
    for (const char of run) {
        if (CJK_PATTERN.test(char)) {
            if (buffer) {
                tokens.push(buffer);
                buffer = '';
            }
            tokens.push(char);
            continue;
        }
        buffer += char;
    }
    if (buffer) {
        tokens.push(buffer);
    }
}

/**
 * 把已转义（换行已换成 `<br>`）的文本切成词元。
 *
 * - 转义代码（`&lt;` 等）单独一个词元，不会被切开；
 * - `<br>` 单独一个词元；
 * - 连续空白原样留成一个词元（不合并、不丢）；
 * - 字母数字（拉丁含重音、希腊、西里尔……）连成一个词；
 * - 其余字符（汉字、假名、谚文、全角标点、普通标点、emoji 码点）逐码点成元。
 *
 * 拼回去必须与原文逐字符一致：词元之间不补任何字符，间距由空白词元自己带着。
 */
function tokenize(text: string): string[] {
    const tokens: string[] = [];
    let cursor = 0;

    for (const match of text.matchAll(TOKEN_PATTERN)) {
        const index = match.index;
        // 正则没覆盖到的字符（标点、全角符号、emoji……）：逐码点成元。
        for (const char of text.slice(cursor, index)) {
            tokens.push(char);
        }

        const token = match[0];
        if (token === '<br>' || WHITESPACE_TOKEN_PATTERN.test(token)) {
            tokens.push(token);
        } else {
            pushWordTokens(tokens, token);
        }
        cursor = index + token.length;
    }

    for (const char of text.slice(cursor)) {
        tokens.push(char);
    }

    return tokens;
}

/**
 * 把一段连续变化的词元按 `<br>` 切成行，每一行各自包一个标记。
 *
 * 行内的首尾空白留在标记外面（标记里不留空格 / 换行），换行本身也留在标记外面 ——
 * 与老版逐词差异的排版一致；被挪到标记外面的空白原样保留，文本一个字符都不丢。
 */
function buildMarked(
    tokens: string[],
    start: number,
    end: number,
    pattern: string
): string[] {
    const result: string[] = [];
    let line: string[] = [];

    const flush = () => {
        if (line.length === 0) {
            return;
        }
        let from = 0;
        let to = line.length;
        while (from < to && WHITESPACE_TOKEN_PATTERN.test(line[from])) {
            from += 1;
        }
        while (to > from && WHITESPACE_TOKEN_PATTERN.test(line[to - 1])) {
            to -= 1;
        }
        for (let i = 0; i < from; i += 1) {
            result.push(line[i]);
        }
        if (to > from) {
            const text = line.slice(from, to).join('');
            result.push(pattern.replace('{{text}}', () => text));
        }
        for (let i = to; i < line.length; i += 1) {
            result.push(line[i]);
        }
        line = [];
    };

    for (let i = start; i < end; i += 1) {
        const token = tokens[i];
        if (token === '<br>') {
            flush();
            result.push('<br>');
            continue;
        }
        line.push(token);
    }
    flush();

    return result;
}

/**
 * Builds an HTML-escaped diff of two strings, wrapping removed and added parts in the given markers.
 *
 * 默认标记是老版 VRCX 的红绿差异（`.x-text-removed` / `.x-text-added`，
 * 颜色 / 删除线 / 底色定义在 `src/styles/globals.css`）。
 *
 * 切词口径见 `tokenize`：英文按词、中日韩逐字，所以改一个字只标那一个字，
 * 不会把整句标掉。完全相同的两段原样返回；有一边为空则整段标成删除 / 新增。
 *
 * @param {unknown} oldValue
 * @param {unknown} newValue
 * @param {string} [markerAddition] HTML template for added parts; `{{text}}` is replaced with the text
 * @param {string} [markerDeletion] HTML template for removed parts; `{{text}}` is replaced with the text
 * @returns {string} HTML string with newlines converted to `<br>`
 */
function formatDifferenceHtml(
    oldValue: unknown,
    newValue: unknown,
    markerAddition = '<span class="x-text-added">{{text}}</span>',
    markerDeletion = '<span class="x-text-removed">{{text}}</span>'
): string {
    const oldText = escapeHtml(oldValue);
    const newText = escapeHtml(newValue);

    // 一模一样：没有可标的地方，原样返回（也不必切词）。
    if (oldText === newText) {
        return oldText;
    }

    const oldTokens = tokenize(oldText);
    const newTokens = tokenize(newText);

    // 有一边是空的：整段标成新增 / 删除。
    if (oldTokens.length === 0) {
        return buildMarked(newTokens, 0, newTokens.length, markerAddition).join(
            ''
        );
    }
    if (newTokens.length === 0) {
        return buildMarked(oldTokens, 0, oldTokens.length, markerDeletion).join(
            ''
        );
    }

    let workBudget = MAX_MATCH_WORK;

    function findLongestMatch(
        oldStart: number,
        oldEnd: number,
        newStart: number,
        newEnd: number
    ): { newStart: number; oldStart: number; size: number } {
        let bestOldStart = oldStart;
        let bestNewStart = newStart;
        let bestSize = 0;
        const lookup = new Map<string, number[]>();

        for (let i = oldStart; i < oldEnd; i += 1) {
            const token = oldTokens[i];
            const positions = lookup.get(token);
            if (positions) {
                positions.push(i);
            } else {
                lookup.set(token, [i]);
            }
        }

        let exhausted = false;
        for (let j = newStart; j < newEnd && !exhausted; j += 1) {
            const positions = lookup.get(newTokens[j]);
            if (!positions) {
                continue;
            }
            for (const i of positions) {
                if (workBudget <= 0) {
                    exhausted = true;
                    break;
                }
                workBudget -= 1;
                let size = 0;
                while (
                    i + size < oldEnd &&
                    j + size < newEnd &&
                    oldTokens[i + size] === newTokens[j + size]
                ) {
                    size += 1;
                    workBudget -= 1;
                    if (workBudget <= 0) {
                        break;
                    }
                }
                if (size > bestSize) {
                    bestOldStart = i;
                    bestNewStart = j;
                    bestSize = size;
                }
            }
        }

        return {
            oldStart: bestOldStart,
            newStart: bestNewStart,
            size: bestSize
        };
    }

    function buildDiff(
        oldStart: number,
        oldEnd: number,
        newStart: number,
        newEnd: number
    ): string[] {
        const result: string[] = [];

        // 先剥掉公共前缀 / 后缀：长简介里绝大部分没变，范围能缩到真正改过的那一小段。
        let prefixSize = 0;
        while (
            oldStart + prefixSize < oldEnd &&
            newStart + prefixSize < newEnd &&
            oldTokens[oldStart + prefixSize] ===
                newTokens[newStart + prefixSize]
        ) {
            prefixSize += 1;
        }
        if (prefixSize > 0) {
            result.push(
                oldTokens.slice(oldStart, oldStart + prefixSize).join('')
            );
            oldStart += prefixSize;
            newStart += prefixSize;
        }

        let suffixSize = 0;
        while (
            oldEnd - suffixSize > oldStart &&
            newEnd - suffixSize > newStart &&
            oldTokens[oldEnd - 1 - suffixSize] ===
                newTokens[newEnd - 1 - suffixSize]
        ) {
            suffixSize += 1;
        }
        const suffix =
            suffixSize > 0
                ? oldTokens.slice(oldEnd - suffixSize, oldEnd).join('')
                : '';
        oldEnd -= suffixSize;
        newEnd -= suffixSize;

        if (oldStart < oldEnd || newStart < newEnd) {
            const pairCount = (oldEnd - oldStart) * (newEnd - newStart);
            const match =
                workBudget > 0 && pairCount <= MAX_FINE_DIFF_PAIRS
                    ? findLongestMatch(oldStart, oldEnd, newStart, newEnd)
                    : null;

            if (match && match.size > 0) {
                if (oldStart < match.oldStart || newStart < match.newStart) {
                    result.push(
                        ...buildDiff(
                            oldStart,
                            match.oldStart,
                            newStart,
                            match.newStart
                        )
                    );
                }
                result.push(
                    oldTokens
                        .slice(match.oldStart, match.oldStart + match.size)
                        .join('')
                );
                if (
                    match.oldStart + match.size < oldEnd ||
                    match.newStart + match.size < newEnd
                ) {
                    result.push(
                        ...buildDiff(
                            match.oldStart + match.size,
                            oldEnd,
                            match.newStart + match.size,
                            newEnd
                        )
                    );
                }
            } else {
                // 找不到公共片段（或范围大到不值得细找）：整段标红 + 整段标绿。
                if (oldStart < oldEnd) {
                    result.push(
                        ...buildMarked(
                            oldTokens,
                            oldStart,
                            oldEnd,
                            markerDeletion
                        )
                    );
                }
                if (newStart < newEnd) {
                    result.push(
                        ...buildMarked(
                            newTokens,
                            newStart,
                            newEnd,
                            markerAddition
                        )
                    );
                }
            }
        }

        if (suffix) {
            result.push(suffix);
        }

        return result;
    }

    return buildDiff(0, oldTokens.length, 0, newTokens.length).join('');
}

export { escapeHtml, formatDifferenceHtml };
