import {
  getBranchColorTheme,
  type BranchColorThemeId,
} from '../../../src/shared/branchThemes';

export function applyBranchColorTheme(themeId: BranchColorThemeId | undefined): void {
  const theme = getBranchColorTheme(themeId);
  const rootStyle = document.documentElement.style;
  if (!theme.colors) {
    for (let i = 0; i < 8; i++) {
      rootStyle.removeProperty(`--wg-dag-${i}`);
    }
    return;
  }
  for (let i = 0; i < theme.colors.length; i++) {
    rootStyle.setProperty(`--wg-dag-${i}`, theme.colors[i]);
  }
}
