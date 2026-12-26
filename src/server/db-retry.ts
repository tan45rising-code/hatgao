/**
 * Neon closes idle connections, and the first query on a warm server after a
 * quiet spell can land on a dead one. Prisma keeps handing that dead
 * connection out for a while, so trying again is not enough: the pool has to be
 * reset first. Only safe for reads, since a write may have gone through before
 * the line dropped.
 */

/**
 * Neon puts an idle database to sleep, and waking it can take longer than the
 * 5 seconds Prisma waits by default, which fails the whole page.
 */
export function withConnectTimeout(url: string | undefined, seconds = 15): string | undefined {
  if (!url || /[?&]connect_timeout=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}connect_timeout=${seconds}`;
}

export function isDroppedConnection(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  return code === "P1017" || /Server has closed the connection/.test(message ?? "");
}

/** Returns a runner that resets the pool once, then retries, for every read caught by the same drop. */
export function createDroppedRetry(reset: () => PromiseLike<unknown>, attempts = 3) {
  let resets = 0;
  let resetting: Promise<void> | null = null;

  return async function retry<T>(run: () => PromiseLike<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      await resetting;
      const resetsBefore = resets;
      try {
        return await run();
      } catch (error) {
        if (attempt >= attempts || !isDroppedConnection(error)) throw error;
        // Skip if someone else has already reset the pool since this try began.
        if (resets === resetsBefore) {
          resets += 1;
          resetting = Promise.resolve(reset()).then(() => {
            resetting = null;
          });
        }
      }
    }
  };
}
