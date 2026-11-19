import { AppIcon } from '~/components/app-icon';
import {
  ProviderPill,
  type ProviderProfile,
  type ProviderTestResult,
} from '~/components/provider-pill';
import { UserMenu, type UserInfo } from './user-menu';
import { Button } from '~/components/ui/button';
import { Kbd } from '~/components/ui/kbd';
import { useTheme } from '~/lib/theme';

interface TopbarProps {
  provider: ProviderProfile;
  profiles?: readonly ProviderProfile[];
  onTestProvider?: () => void;
  testingProvider?: boolean;
  providerTest?: ProviderTestResult | null;
  user: UserInfo;
  onSignOut: () => void;
  onChangePassword?: () => void;
  onRecoveryCodes?: () => void;
  onSearch: () => void;
  sealed?: boolean;
}

export function Topbar({
  provider,
  profiles,
  onTestProvider,
  testingProvider,
  providerTest,
  user,
  onSignOut,
  onChangePassword,
  onRecoveryCodes,
  onSearch,
  sealed = false,
}: TopbarProps) {
  const { resolved, toggle } = useTheme();
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
      <button
        type="button"
        onClick={onSearch}
        className="flex h-9 max-w-md flex-1 items-center gap-2 rounded-md border border-border bg-surface-2 px-3 text-small text-text-3 transition-colors duration-fast ease-standard hover:border-border-strong"
      >
        <AppIcon name="common.search" size={16} />
        <span className="flex-1 text-left">Search or jump to…</span>
        <Kbd>⌘</Kbd>
        <Kbd>K</Kbd>
      </button>
      <div className="ml-auto flex items-center gap-3">
        {sealed ? (
          <span
            className="flex items-center gap-1.5 rounded-full border border-success/30 bg-success-soft px-2.5 py-1 text-caption text-success"
            title="This deployment only reaches hosts inside the tenant network."
          >
            <AppIcon name="common.lock" size={16} />
            Sealed
          </span>
        ) : null}
        <ProviderPill
          active={provider}
          profiles={profiles}
          onTest={onTestProvider}
          testing={testingProvider}
          testResult={providerTest}
        />
        <Button
          variant="ghost"
          size="icon"
          onClick={toggle}
          aria-label={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          <AppIcon name={resolved === 'dark' ? 'common.sun' : 'common.moon'} size={20} />
        </Button>
        <UserMenu
          user={user}
          onSignOut={onSignOut}
          onChangePassword={onChangePassword}
          onRecoveryCodes={onRecoveryCodes}
        />
      </div>
    </header>
  );
}
