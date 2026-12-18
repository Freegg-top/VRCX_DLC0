// 播放核心对外的入口。
//
// 界面只从这里取：
//   - `NeteasePlayerHost`：整个应用里挂载一次，创建隐藏的 `<audio>`、驱动播放、同步系统媒体控制。
//   - `useNeteasePlayer()`：状态 + 动作（队列、当前歌曲、播放状态、歌词、失败原因……）。
//   - `onPlayerKeyDown`：挂在网易云页面根元素上的键盘处理（空格、Ctrl/Cmd + ←/→）。

export { NeteasePlayerHost } from './NeteasePlayerHost';
export { useNeteasePlayer } from './neteasePlayerStore';
export { onPlayerKeyDown } from './playerKeyboard';
export type { PlayerKeyDownEvent } from './playerKeyboard';
export type {
    NeteasePlayerActions,
    NeteasePlayerState,
    NeteasePlayerStore,
    NeteaseQueueItem,
    PlayMode
} from './playerTypes';
