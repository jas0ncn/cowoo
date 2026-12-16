export async function withScreenSnapDeadline<T>(
  operation: Promise<T>,
  timeout: number
): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Screen Snap operation timed out')), timeout)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}
