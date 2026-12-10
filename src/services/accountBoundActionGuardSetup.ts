import { configureAccountBoundActionGuard } from './accountBoundActionGuard';
import i18n from './i18nService';
import { toast } from './toastService';

/**
 * 聚合态拦截器的文案 / 提示注入。
 *
 * 只在应用入口（main.ts）import 一次：把 i18n 与 toast 挡在仓储层与动作封装
 * 的模块图之外，单测里拦截器保持静默（见 accountBoundActionGuard 的说明）。
 */
configureAccountBoundActionGuard({
    translate: (key) => i18n.t(key),
    notify: (message) => {
        toast.add({
            type: 'warning',
            title: message
        });
    }
});
