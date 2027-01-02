// 网易云客户端的内容页：外壳只从这一个入口取页面组件与约定类型。

export { AlbumPage } from './AlbumPage';
export { DailyPage } from './DailyPage';
export { PersonalFmPage } from './PersonalFmPage';
export { RecentPage } from './RecentPage';
export {
    AlbumCardGrid,
    AlbumCardItem,
    AlbumCardRow,
    ArtistCardGrid,
    ArtistCardItem,
    CardGrid,
    CardRow,
    PlaylistCardGrid,
    PlaylistCardItem,
    ToplistCardGrid,
    ToplistCardItem,
    ToplistCardRow
} from './CardGrid';
export type { CardRowProps } from './CardGrid';
export { CategoryPage } from './CategoryPage';
export { DiscoverPage } from './DiscoverPage';
export { MyPlaylistsPage } from './MyPlaylistsPage';
export { ArtistPage } from './ArtistPage';
export { PageHeader } from './PageHeader';
export type { PageHeaderMeta, PageHeaderProps } from './PageHeader';
export { PlaylistPage } from './PlaylistPage';
export { SearchPage } from './SearchPage';
export { ToplistsPage } from './ToplistsPage';
export { TrackTable, TrackTableFooter } from './TrackTable';
export type { TrackTableProps } from './TrackTable';

export {
    CardGridSkeleton,
    CardRowSkeleton,
    CoverImage,
    DetailHeaderSkeleton,
    LoginRequired,
    PAGE_CLASS,
    PageEmpty,
    PageError,
    SectionBody,
    SectionHeader,
    SegmentedControl,
    TrackListSkeleton,
    errorMessage,
    formatDate
} from './shared';
export type { PageActions, PageStatus, SegmentedOption } from './shared';

export { useInfiniteScroll } from './hooks/useInfiniteScroll';
export type { InfiniteScrollOptions } from './hooks/useInfiniteScroll';
export { usePagedList } from './hooks/usePagedList';
export type { PagedList, PagedListOptions } from './hooks/usePagedList';
export { usePageResource } from './hooks/usePageResource';
export type { PageResource } from './hooks/usePageResource';
export { SEARCH_KINDS, useSearchTabs } from './hooks/useSearchTabs';
export type { SearchTabState, SearchTabs } from './hooks/useSearchTabs';
