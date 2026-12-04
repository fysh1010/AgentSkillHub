interface TranslationQueueOptions {
  translate: (text: string) => Promise<string>;
  onTranslated: (text: string, translation: string) => void;
  enabled?: boolean;
  concurrency?: number;
  cooldownMs?: number;
  now?: () => number;
}

/** 限制翻译请求数量；重复渲染不能重复排队，失败也不应触发重试风暴。 */
export function createTranslationQueue(options: TranslationQueueOptions) {
  const concurrency = options.concurrency ?? 3;
  const cooldownMs = options.cooldownMs ?? 60_000;
  const now = options.now ?? Date.now;
  const queued: string[] = [];
  const pending = new Set<string>();
  const failedUntil = new Map<string, number>();
  let enabled = options.enabled ?? true;
  let active = 0;

  function drain() {
    while (enabled && active < concurrency && queued.length) {
      const text = queued.shift()!;
      active++;
      void run(text);
    }
  }

  async function run(text: string) {
    try {
      const translation = await options.translate(text);
      if (!translation.trim()) throw new Error("翻译内容为空");
      options.onTranslated(text, translation);
      failedUntil.delete(text);
    } catch {
      failedUntil.set(text, now() + cooldownMs);
    } finally {
      pending.delete(text);
      active--;
      drain();
    }
  }

  function request(text: string): boolean {
    if (!enabled || pending.has(text)) return false;
    const current = now();
    if ((failedUntil.get(text) ?? 0) > current) return false;
    // 只保留仍在冷却期的失败，长期使用不会不断积累过期记录。
    for (const [key, until] of failedUntil) if (until <= current) failedUntil.delete(key);
    pending.add(text);
    queued.push(text);
    drain();
    return true;
  }

  function setEnabled(value: boolean) {
    enabled = value;
    if (!value) {
      for (const text of queued) pending.delete(text);
      queued.length = 0;
    } else drain();
  }

  return { request, setEnabled };
}
