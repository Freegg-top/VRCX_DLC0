/**
 * 「重新解析」的预填输入。
 *
 * 历史页跳转前把输入写进来，解析页挂载时取走一次。
 * 不用路由查询串是因为输入常是带 `?`、`#`、`&` 的分享文案，塞进 hash 容易被截断。
 */

let pendingInput: string | null = null;

/** 记下要预填的输入；空白输入直接忽略，免得解析页被空文本触发一次解析。 */
export function setParsePrefill(input: string): void {
    const text = input.trim();
    pendingInput = text ? text : null;
}

/** 取走预填输入（只给一次，取过就清空）。 */
export function consumeParsePrefill(): string | null {
    const text = pendingInput;
    pendingInput = null;
    return text;
}
