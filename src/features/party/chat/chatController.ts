// 聊天界面拿控制器的唯一入口。
//
// 界面只通过 `channelController` 的方法发起操作、通过 `useChannelStore` 读结果；
// 这里单独再包一层，是为了让组件测试只 mock 这一层（`vi.mock('./chatController')`），
// 不必把整个控制器实现（轮询、发送排队、图片缓存）拉进测试进程。

import { channelController as controller } from '@/features/party/channel/channelController';
import type { ChannelControllerApi } from '@/features/party/channel/channelControllerApi';

export const channelController: ChannelControllerApi = controller;
