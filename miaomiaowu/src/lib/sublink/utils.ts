// Utility functions for sublink-worker

export function deepCopy<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj))
}
