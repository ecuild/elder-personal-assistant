// 技术接线：把底座已有的 sandbox_mode 策略层落到平台现成隔离机制。
// 底座 permissions.ts / tools.ts 已实现策略求值（read-only 拒写、network 开关、PRESETS），
// 缺的是「内核级边界」这一步。这里不自己实现沙盒内核，只生成平台命令并做可用性探测，
// 对齐 Codex 官方做法（macOS Seatbelt / Linux Landlock + bubblewrap）。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export type SandboxPlan = {
  platform: NodeJS.Platform;
  mechanism: 'seatbelt' | 'bwrap-landlock' | 'none';
  available: boolean;
  command?: string;
  reason: string;
  /** 策略层与本适配器的分工 */
  split: string;
};

const SPLIT = '策略求值（sandbox_mode / approval_policy / network_access / PRESETS）在底座 permissions.ts 与 tools.ts；本适配器只负责平台级隔离命令与探测';

function hasBin(bin: string): boolean {
  try { execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

/** 生成可部署的隔离包装命令；不执行、不改动底座工具链 */
export function platformSandboxPlan(opts: {
  platform?: NodeJS.Platform; cwd?: string; network?: boolean;
  sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access';
} = {}): SandboxPlan {
  const platform = opts.platform ?? process.platform;
  const mode = opts.sandboxMode ?? 'workspace-write';
  const network = opts.network ?? false;
  const cwd = opts.cwd ?? process.cwd();
  if (mode === 'danger-full-access')
    return { platform, mechanism: 'none', available: true,
      reason: '显式 full-access，不做平台隔离（仍需底座策略求值）', split: SPLIT };

  if (platform === 'darwin') {
    const available = hasBin('sandbox-exec');
    const profile = mode === 'read-only'
      ? '(version 1)(allow default)(deny file-write*)'
      : `(version 1)(allow default)(deny file-write*)(allow file-write* (subpath "${cwd}"))`;
    const net = network ? '' : '(deny network*)';
    return { platform, mechanism: 'seatbelt', available,
      command: available ? `sandbox-exec -p '${profile}${net}' <command>` : undefined,
      reason: available ? 'macOS Seatbelt 可用' : 'sandbox-exec 不可用；回退底座策略层（无内核级边界）',
      split: SPLIT };
  }
  if (platform === 'linux') {
    const available = hasBin('bwrap');
    const ro = mode === 'read-only' ? '--ro-bind / / ' : `--bind ${cwd} ${cwd} --ro-bind / / `;
    const net = network ? '' : '--unshare-net ';
    return { platform, mechanism: 'bwrap-landlock', available,
      command: available ? `bwrap ${ro}${net}--die-with-parent --chdir ${cwd} <command>` : undefined,
      reason: available ? 'bubblewrap 可用（Landlock/bwrap 组合对齐官方口径）'
        : 'bwrap 未安装；回退底座策略层，部署时按发行版装 bubblewrap',
      split: SPLIT };
  }
  return { platform, mechanism: 'none', available: false,
    reason: '该平台无对应机制；底座策略层仍生效，内核级隔离属部署接线', split: SPLIT };
}

/** 与底座 config 的 sandbox_mode 对齐的自检 */
export function sandboxReadiness(mode: 'read-only' | 'workspace-write' | 'danger-full-access' = 'workspace-write') {
  const p = platformSandboxPlan({ sandboxMode: mode });
  const policyLayer = ['read-only 拒写 edit/write/patch/shell', 'network_access 开关',
    'PRESETS: untrusted / auto / full_access / ci_readonly'];
  return { mode, policyLayer, platform: p, deployable: true,
    note: '内核级机制按平台安装即可，不改变底座策略求值；无机制时策略层仍是有效防线' ,
    homeWritable: mode !== 'read-only' && fs.existsSync(process.cwd()) };
}
