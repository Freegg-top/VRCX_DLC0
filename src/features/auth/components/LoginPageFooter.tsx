import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';

import type { useLoginPageController } from '../useLoginPageController';

type LoginActions = ReturnType<typeof useLoginPageController>['actions'];

export function LoginPageFooter({
    onOpenGithub
}: {
    onOpenGithub: LoginActions['openGithub'];
}) {
    const { t } = useTranslation();
    return (
        <div className="text-muted-foreground/65 mt-4 grid shrink-0 grid-cols-1 items-center gap-y-1 text-center text-[0.7rem]">
            <div className="flex justify-center">
                <Button
                    type="button"
                    variant="link"
                    className="text-muted-foreground/75 h-auto p-0 text-[0.7rem]"
                    onClick={onOpenGithub}
                >
                    GitHub
                </Button>
            </div>
            <div>{t('view.login.unofficial')}</div>
        </div>
    );
}
