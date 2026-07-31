/** 直接备份目标卷的纯校验规则。 */

const GIB = 1024 ** 3
const MIN_RESERVE_BYTES = 2 * GIB
const MAX_RESERVE_BYTES = 20 * GIB

export class DownloadTargetPolicyError extends Error {
  constructor(
    readonly code: 'download:insufficient_space' | 'download:target_volume_changed',
    message: string,
  ) {
    super(message)
    this.name = 'DownloadTargetPolicyError'
  }
}

/** 保留卷容量 5%，但不低于 2 GiB、不高于 20 GiB。 */
export function calculateReserveBytes(totalBytes: number): number {
  return Math.min(MAX_RESERVE_BYTES, Math.max(MIN_RESERVE_BYTES, totalBytes * 0.05))
}

/** 预留目标卷安全余量；估算未知时传 0，仍保证保留空间。 */
export function assertEnoughSpace(
  freeBytes: number,
  estimatedDownloadBytes: number,
  totalBytes: number,
): void {
  const requiredBytes = estimatedDownloadBytes + calculateReserveBytes(totalBytes)
  if (freeBytes < requiredBytes) {
    throw new DownloadTargetPolicyError(
      'download:insufficient_space',
      `download target has insufficient space: need ${requiredBytes} bytes, available ${freeBytes}`,
    )
  }
}

/** 磁盘挂载点可改变，使用 filesystem device id 而非路径判断是否仍为同一卷。 */
export function assertMatchingVolume(expectedDevice: string, actualDevice: string): void {
  if (expectedDevice !== actualDevice) {
    throw new DownloadTargetPolicyError(
      'download:target_volume_changed',
      'download target volume changed',
    )
  }
}
