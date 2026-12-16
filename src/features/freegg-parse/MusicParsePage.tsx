// 歌单/单曲解析页（路由 `/music-parse`）。
// 界面与状态都在 `music-parse/` 里，这里只做导出，路由按具名导出取。

import { MusicParseView } from './music-parse/MusicParseView';

export function MusicParsePage() {
    return <MusicParseView />;
}

export default MusicParsePage;
