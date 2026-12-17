// 视频卡片网格：推荐 / 排行 / 搜索 / 历史 / 收藏 / UP 主主页共用。

import type { MiniBiliCard } from './miniBiliModel';
import { VideoCard } from './VideoCard';

export function VideoGrid({
    cards,
    pendingLink,
    onOpen,
    onCopyLink,
    onOpenUploader
}: {
    cards: readonly MiniBiliCard[];
    pendingLink: string | null;
    onOpen: (card: MiniBiliCard) => void;
    onCopyLink: (card: MiniBiliCard) => void;
    /** 点了 UP 主名字：进 UP 主主页；不传就不渲染成按钮。 */
    onOpenUploader?: (card: MiniBiliCard) => void;
}) {
    return (
        <div
            className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4"
            data-testid="mini-bili-grid"
        >
            {cards.map((card) => (
                <VideoCard
                    key={card.key}
                    card={card}
                    pending={pendingLink === card.bvid}
                    onOpen={onOpen}
                    onCopyLink={onCopyLink}
                    onOpenUploader={onOpenUploader}
                />
            ))}
        </div>
    );
}
