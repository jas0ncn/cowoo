export class AsyncEventChannel<T> implements AsyncIterable<T> {
  private buffer: (T | undefined)[] = []
  private head = 0
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = []
  private closed = false

  push(item: T): void {
    if (this.closed) {
      return
    }
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter({ value: item, done: false })
      return
    }
    this.buffer.push(item)
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    while (this.waiters.length > 0) {
      this.waiters.shift()?.({ value: undefined as unknown as T, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.head < this.buffer.length) {
          const value = this.buffer[this.head] as T
          this.buffer[this.head++] = undefined
          // Release consumed events immediately and compact large backlogs in batches.
          if (this.head === this.buffer.length) {
            this.buffer.length = this.head = 0
          } else if (this.head >= 1024 && this.head * 2 >= this.buffer.length) {
            this.buffer = this.buffer.slice(this.head)
            this.head = 0
          }
          return Promise.resolve({ value, done: false })
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined as unknown as T, done: true })
        }
        return new Promise<IteratorResult<T>>((resolve) => {
          this.waiters.push(resolve)
        })
      }
    }
  }
}
