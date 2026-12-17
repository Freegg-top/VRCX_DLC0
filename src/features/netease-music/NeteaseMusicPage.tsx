// 网易云页面（路由 `/netease-music`）。
// 界面与状态都在同目录的 hook / 组件里，这里只做导出，路由按具名导出取。

import { NeteaseMusicView } from './NeteaseMusicView';

export function NeteaseMusicPage() {
    return <NeteaseMusicView />;
}

export default NeteaseMusicPage;
