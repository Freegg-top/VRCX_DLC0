// 小B站页面（路由 `/mini-bili`）。
// 界面与状态都在 `MiniBiliView` / `useMiniBili` 里，这里只做导出，路由按具名导出取。

import { MiniBiliView } from './MiniBiliView';

export function MiniBiliPage() {
    return <MiniBiliView />;
}

export default MiniBiliPage;
