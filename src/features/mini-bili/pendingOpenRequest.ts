/**
 * 「待打开请求」：别的页面（例如「解析链接」弹窗）想在小B站里打开某个视频或直播间时，
 * 先把请求写在这里，再跳到 `/mini-bili`。
 *
 * 小B站的页面状态在 `useMiniBili` 里、不读 URL 参数，所以请求走模块级变量：
 * 页面挂载时取走一次；页面已经挂着时（弹窗就是从页头打开的）由订阅者立刻取走。
 */

export type MiniBiliOpenRequest =
    | { kind: 'video'; bvid: string; cid: number | null }
    | {
          kind: 'live';
          roomId: number;
          title: string;
          uname: string;
          /** 0 未开播，1 直播中，2 轮播。 */
          liveStatus: number;
      };

let pending: MiniBiliOpenRequest | null = null;
const listeners = new Set<() => void>();

/** 记下要打开的视频 / 直播间，并通知已经挂载的小B站页面。 */
export function requestMiniBiliOpen(request: MiniBiliOpenRequest): void {
    pending = request;
    // 订阅者只有小B站页面：它收到通知就把请求取走（取过就清空，不会被取两次）。
    for (const listener of listeners) {
        listener();
    }
}

/** 取走待打开请求（只给一次，取过就清空）。 */
export function consumeMiniBiliOpenRequest(): MiniBiliOpenRequest | null {
    const request = pending;
    pending = null;
    return request;
}

/** 订阅新写进来的请求；返回取消订阅函数。 */
export function subscribeMiniBiliOpenRequest(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
