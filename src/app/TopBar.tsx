// Top bar (M6-01, ADR-021 D-35): the product mark and name at the left of the
// one header row (M10-08·O3, D-47), and at the right end of that row Tell me
// (M10-08·O2), the theme toggle (M7-11, ADR-023 D-42), the GitHub issue
// link and the full-screen button (no home link since V1, ADR-029: two release domains).
import { useId } from 'react';
import { WeatherSunny20Regular } from '@fluentui/react-icons/svg/weather-sunny';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '../ui/components';
import { CommandIcon } from '../ui/icons/CommandIcon';
import { commandLabelKey } from './commandLabels';
import { runCommand } from './commands/dispatch';
import { useCommandState } from './commands/useCommandState';
import { useFullScreen } from './fullScreen';
import { EXTERNAL_LINK, currentIssueUrl } from './links';
import { shortcutText } from './keys/labels';
import { useTheme } from './theme';

/**
 * The app icon (public/icons/icon.svg, our own artwork, rule 15: the owner's
 * blue arrow mark on a white rounded tile) drawn inline, so showing it costs no
 * request. tests/app/topBar.test.tsx keeps it equal to the file. The gradient
 * ids are made unique per instance: the mark is drawn in more than one place,
 * and a reference to a gradient inside a hidden copy would paint nothing.
 */
export function AppMark({ className }: { className?: string }) {
  const id = useId();
  const arrow = `${id}ta`;
  const light = `${id}tl`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      aria-hidden="true"
      focusable="false"
      {...(className ? { className } : {})}
    >
      <defs>
        <linearGradient
          id={arrow}
          gradientUnits="userSpaceOnUse"
          x1="285"
          y1="74"
          x2="470"
          y2="330"
        >
          <stop offset="0" stopColor="#079afe" />
          <stop offset="1" stopColor="#0762e0" />
        </linearGradient>
        <linearGradient
          id={light}
          gradientUnits="userSpaceOnUse"
          x1="70"
          y1="240"
          x2="150"
          y2="432"
        >
          <stop offset="0" stopColor="#16bef3" />
          <stop offset="1" stopColor="#0c9cf4" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="112" fill="#ffffff" />
      <g transform="translate(256 256) scale(0.745) translate(-256.95 -253.35)">
        <path
          d="M24.6 427.1 24.3 426.9 24.2 426.5 25.1 421.2 27.4 408.2 30.8 391.9 35.6 372.0 41.3 351.5 46.9 334.2 52.3 319.8 58.7 304.5 66.4 288.2 74.7 273.1 81.8 261.5 86.6 254.4 91.2 247.9 100.9 235.4 109.8 225.2 120.6 214.4 130.2 206.1 136.6 201.1 142.4 196.9 149.4 192.3 155.6 188.6 160.4 185.9 168.6 181.8 180.4 176.8 185.1 175.1 194.5 172.1 207.6 168.8 215.8 167.3 222.9 166.3 230.6 165.6 236.9 165.2 248.8 165.1 260.1 165.7 271.4 167.1 283.5 169.4 288.9 170.8 296.0 172.9 348.6 203.0 348.7 203.2 348.5 203.6 347.8 203.7 342.9 202.9 332.6 201.8 313.9 200.4 302.1 200.1 291.8 200.1 278.1 200.6 265.5 201.6 251.5 203.3 239.2 205.4 230.0 207.4 223.5 209.1 213.9 211.8 202.0 215.8 192.1 219.7 180.5 224.9 171.5 229.6 161.1 235.6 151.5 241.8 141.9 248.8 130.9 257.7 120.9 266.6 109.9 277.2 101.3 286.5 92.3 297.0 84.1 307.5 74.9 320.2 66.2 333.8 60.2 343.9 53.4 356.2 46.7 369.9 40.7 383.2 35.3 396.5 29.9 411.2 25.1 426.6Z"
          fill="#0744a7"
        />
        <path
          d="M135.1 432.8 23.8 432.8 23.3 432.4 26.4 421.9 29.9 411.2 33.6 401.1 38.2 389.2 42.3 379.5 46.7 369.9 53.4 356.2 57.3 349.0 62.4 340.0 68.7 329.8 74.9 320.2 80.6 312.2 86.1 304.9 92.3 297.0 98.4 289.8 105.2 282.2 109.9 277.2 118.9 268.4 130.9 257.7 141.9 248.8 149.0 243.6 156.4 238.6 168.1 231.4 176.2 227.1 183.4 223.6 196.8 217.8 205.5 214.6 211.5 212.6 223.5 209.1 232.8 206.8 242.5 204.8 258.8 202.3 266.8 201.4 276.1 200.7 288.2 200.2 305.6 200.2 312.8 200.4 332.0 201.8 347.5 203.7 347.7 204.0 347.2 204.4 335.4 206.2 321.1 209.1 310.1 211.8 300.6 214.6 290.1 218.1 279.2 222.2 268.2 226.9 257.0 232.4 245.9 238.6 236.5 244.3 226.9 250.8 218.8 256.8 209.8 264.1 202.8 270.2 196.5 276.1 189.2 283.6 184.4 289.0 178.6 296.2 172.8 304.1 167.2 312.8 162.3 321.1 157.4 330.6 153.4 339.5 149.4 349.8 146.7 357.9 143.6 368.8 141.4 377.6 139.4 387.8 138.1 396.5 136.7 408.4 135.7 422.9 135.6 432.4Z"
          fill={`url(#${light})`}
        />
        <path
          d="M285.4 336.6 285.0 336.4 284.8 336.1 284.8 238.5 285.1 238.1 286.2 237.4 348.9 204.8 350.0 204.2 350.1 203.9 285.1 166.8 284.8 166.4 284.8 74.2 285.2 73.8 483.5 195.4 486.1 197.3 488.4 199.6 489.9 202.1 490.6 204.8 490.4 206.5 489.1 209.2 486.6 211.7 484.4 213.3Z"
          fill={`url(#${arrow})`}
        />
      </g>
    </svg>
  );
}

/**
 * The visual product name. It is also the page's heading (the `h1` screen
 * readers used before M6-01), with the mark decorative beside it.
 */
export function Brand() {
  const { t } = useTranslation();
  return (
    <div className="app-brand" data-testid="app-brand">
      <AppMark className="app-brand-mark" />
      <h1 className="app-brand-name">{t('app.name')}</h1>
    </div>
  );
}

function TopBarLink({ id, href }: { id: string; href: string }) {
  const { t } = useTranslation();
  const label = t(commandLabelKey(id));
  return (
    <Tooltip content={label}>
      <a
        className="top-bar-button ui-focusable"
        href={href}
        aria-label={label}
        data-command={id}
        {...EXTERNAL_LINK}
      >
        <CommandIcon id={id} className="top-bar-icon" />
      </a>
    </Tooltip>
  );
}

function FullScreenButton() {
  const { t } = useTranslation();
  const on = useFullScreen();
  const state = useCommandState('view.fullScreen');
  const id = on ? 'view.exitFullScreen' : 'view.fullScreen';
  const label = t(commandLabelKey(id));
  const reason = state.enabled ? null : t(state.reason);
  return (
    <Tooltip content={reason ? `${label} — ${reason}` : label}>
      <button
        type="button"
        className="top-bar-button ui-focusable"
        aria-label={label}
        aria-disabled={reason ? true : undefined}
        data-command="view.fullScreen"
        data-testid="full-screen"
        onClick={() => {
          void runCommand(id);
        }}
      >
        <CommandIcon id={id} className="top-bar-icon" />
      </button>
    </Tooltip>
  );
}

/**
 * Light / dark theme (M7-11, D-42): a toggle named "Dark Theme", pressed in
 * dark. The moon offers dark; in dark the sun offers light again.
 */
function ThemeButton() {
  const { t } = useTranslation();
  const dark = useTheme() === 'dark';
  const label = t(commandLabelKey('view.darkTheme'));
  const keys = shortcutText('view.darkTheme', t);
  return (
    <Tooltip content={keys ? t('ribbon.withShortcut', { label, keys }) : label}>
      <button
        type="button"
        className="top-bar-button ui-focusable"
        aria-label={label}
        aria-pressed={dark}
        data-command="view.darkTheme"
        data-testid="theme-toggle"
        onClick={() => {
          void runCommand('view.darkTheme');
        }}
      >
        {dark ? (
          <WeatherSunny20Regular aria-hidden className="top-bar-icon" />
        ) : (
          <CommandIcon id="view.darkTheme" className="top-bar-icon" />
        )}
      </button>
    </Tooltip>
  );
}

/** Tell me (M10-08·O2): find a command by name and run it; Alt+Q from anywhere. */
function TellMeButton() {
  const { t } = useTranslation();
  const label = t(commandLabelKey('app.tellMe'));
  const keys = shortcutText('app.tellMe', t);
  return (
    <Tooltip content={keys ? t('ribbon.withShortcut', { label, keys }) : label}>
      <button
        type="button"
        className="top-bar-button ui-focusable"
        aria-label={label}
        aria-haspopup="dialog"
        {...(keys ? { 'aria-keyshortcuts': keys } : {})}
        data-command="app.tellMe"
        data-testid="tell-me-button"
        onClick={() => {
          void runCommand('app.tellMe');
        }}
      >
        <CommandIcon id="app.tellMe" className="top-bar-icon" />
      </button>
    </Tooltip>
  );
}

/** The right end of the ribbon's tab row: tell me, theme, report an issue, full screen. */
export function TopBarActions() {
  const { t } = useTranslation();
  return (
    <div className="top-bar-actions" role="group" aria-label={t('topBar.label')}>
      <TellMeButton />
      <ThemeButton />
      {/* Version, browser and OS only (rule 10); they do not change while the app runs. */}
      <TopBarLink id="app.reportIssue" href={currentIssueUrl(t)} />
      <FullScreenButton />
    </div>
  );
}
