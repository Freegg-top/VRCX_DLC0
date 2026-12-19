// 放映厅页面的对外入口（`/channel/cinema` 路由按名字取 `CinemaPage`）。
//
// `CinemaView` 是普通频道与群组频道共用的界面本体（群组频道的入口在
// `src/features/party/group/ui/GroupCinemaPage.tsx`）。

export { CinemaPage, CinemaView } from './CinemaPage';
export type { CinemaViewProps } from './CinemaPage';
export {
    channelCinemaActions,
    useChannelCinemaView,
    type CinemaActionResult,
    type CinemaActions,
    type CinemaChannelView,
    type CinemaParticipant,
    type CinemaSyncStatus
} from './cinemaSource';
