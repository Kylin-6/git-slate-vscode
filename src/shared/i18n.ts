import messages from './messages.en.json';

// Webviews receive VS Code's locale in <html lang>. The extension host sets it on activation.
const page = (globalThis as { document?: { documentElement: { lang: string } } }).document;
let chinese = (page?.documentElement.lang || 'zh').startsWith('zh');

export function setLanguage(language: string): void {
  chinese = language.toLowerCase().startsWith('zh');
}

export function tr(key: keyof typeof messages, ...values: unknown[]): string {
  const message = chinese ? key : messages[key];
  if (!values.length) return message;
  return message.replace(/\{(\d+)(?::(s|es))?\}/g, (_, index: string, suffix?: string) => {
    const value = values[Number(index)];
    if (suffix) return Number(value) === 1 ? '' : suffix;
    return String(value);
  });
}
