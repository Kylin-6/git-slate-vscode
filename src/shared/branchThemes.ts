import { tr } from './i18n.js';
export type BranchColorThemeId =
  | 'adaptive'
  | 'slate'
  | 'tokyo'
  | 'catppuccin'
  | 'nord'
  | 'gruvbox'
  | 'cyberpunk'
  | 'sakura';

export type EightColorTuple = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

export interface BranchColorTheme {
  id: BranchColorThemeId;
  name: string;
  enName: string;
  description: string;
  /** CSS colors written to --wg-dag-0..7; null means use theme.css adaptive tokens. */
  colors: EightColorTuple | null;
  /** Concrete hex colors used for swatch / mini-graph previews in Settings UI. */
  previewColors: EightColorTuple;
}

export const BRANCH_COLOR_THEMES: readonly BranchColorTheme[] = [
  {
    id: 'adaptive',
    name: tr('原生自适应'),
    enName: 'Adaptive',
    description: tr('跟随当前 VS Code 主题语义色，自动适配深浅色主题'),
    colors: null,
    previewColors: [
      '#3794ff',
      '#73c991',
      '#4ec9b0',
      '#e2c08d',
      '#c586c0',
      '#f48771',
      '#d7ba7d',
      '#75beff',
    ],
  },
  {
    id: 'slate',
    name: tr('冰川板岩'),
    enName: 'Slate Glacier',
    description: tr('GitSlate 品牌色系：清冽钴蓝、极光薄荷与琥珀暖金'),
    colors: [
      '#4ea1ff',
      '#38d39f',
      '#2dd4bf',
      '#f5b851',
      '#a78bfa',
      '#fb7185',
      '#60a5fa',
      '#fbbf24',
    ],
    previewColors: [
      '#4ea1ff',
      '#38d39f',
      '#2dd4bf',
      '#f5b851',
      '#a78bfa',
      '#fb7185',
      '#60a5fa',
      '#fbbf24',
    ],
  },
  {
    id: 'tokyo',
    name: tr('东京霓虹'),
    enName: 'Tokyo Night',
    description: tr('电光蓝、霓虹青与暮夜紫的现代高质感暗夜色板'),
    colors: [
      '#7aa2f7',
      '#73daca',
      '#bb9af7',
      '#e0af68',
      '#f7768e',
      '#2ac3de',
      '#9ece6a',
      '#ff9e64',
    ],
    previewColors: [
      '#7aa2f7',
      '#73daca',
      '#bb9af7',
      '#e0af68',
      '#f7768e',
      '#2ac3de',
      '#9ece6a',
      '#ff9e64',
    ],
  },
  {
    id: 'catppuccin',
    name: tr('猫布奇诺'),
    enName: 'Catppuccin Mocha',
    description: tr('温润柔和的马卡龙护眼色阶，长时间阅图轻松不刺眼'),
    colors: [
      '#89b4fa',
      '#a6e3a1',
      '#94e2d5',
      '#f9e2af',
      '#cba6f7',
      '#f38ba8',
      '#fab387',
      '#74c7ec',
    ],
    previewColors: [
      '#89b4fa',
      '#a6e3a1',
      '#94e2d5',
      '#f9e2af',
      '#cba6f7',
      '#f38ba8',
      '#fab387',
      '#74c7ec',
    ],
  },
  {
    id: 'nord',
    name: tr('北欧极光'),
    enName: 'Nord Frost',
    description: tr('低饱和冷调极光蓝绿，冷静克制、层次清晰'),
    colors: [
      '#88c0d0',
      '#a3be8c',
      '#81a1c1',
      '#ebcb8b',
      '#b48ead',
      '#bf616a',
      '#d08770',
      '#8fbcbb',
    ],
    previewColors: [
      '#88c0d0',
      '#a3be8c',
      '#81a1c1',
      '#ebcb8b',
      '#b48ead',
      '#bf616a',
      '#d08770',
      '#8fbcbb',
    ],
  },
  {
    id: 'gruvbox',
    name: tr('复古暖调'),
    enName: 'Gruvbox Warm',
    description: tr('经典高对比复古暖色：松石青、橄榄绿、芥末黄与砖红'),
    colors: [
      '#83a598',
      '#b8bb26',
      '#8ec07c',
      '#fabd2f',
      '#d3869b',
      '#fb4934',
      '#fe8019',
      '#689d6a',
    ],
    previewColors: [
      '#83a598',
      '#b8bb26',
      '#8ec07c',
      '#fabd2f',
      '#d3869b',
      '#fb4934',
      '#fe8019',
      '#689d6a',
    ],
  },
  {
    id: 'cyberpunk',
    name: tr('赛博脉冲'),
    enName: 'Cyber Pulse',
    description: tr('高饱和霓虹撞色，复杂多分支一眼锁定各条泳道'),
    colors: [
      '#00e5ff',
      '#00f5a0',
      '#ff2e97',
      '#ffd166',
      '#b56bff',
      '#ff6b4a',
      '#4df0ff',
      '#a8ff60',
    ],
    previewColors: [
      '#00e5ff',
      '#00f5a0',
      '#ff2e97',
      '#ffd166',
      '#b56bff',
      '#ff6b4a',
      '#4df0ff',
      '#a8ff60',
    ],
  },
  {
    id: 'sakura',
    name: tr('樱落暮云'),
    enName: 'Sakura Dusk',
    description: tr('樱花粉、翡翠青与暮云紫，优雅轻盈又具高辨识度'),
    colors: [
      '#f472b6',
      '#34d399',
      '#38bdf8',
      '#fbbf24',
      '#c084fc',
      '#fb7185',
      '#f59e0b',
      '#818cf8',
    ],
    previewColors: [
      '#f472b6',
      '#34d399',
      '#38bdf8',
      '#fbbf24',
      '#c084fc',
      '#fb7185',
      '#f59e0b',
      '#818cf8',
    ],
  },
];

export const BRANCH_COLOR_THEME_IDS: readonly BranchColorThemeId[] = BRANCH_COLOR_THEMES.map(
  (t) => t.id,
);

export function getBranchColorTheme(id: string | undefined): BranchColorTheme {
  return BRANCH_COLOR_THEMES.find((t) => t.id === id) ?? BRANCH_COLOR_THEMES[0];
}
