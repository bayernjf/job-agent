/**
 * 登录身份来源。
 *
 * GitHub / Gitee 同时也是代码托管平台（SupportedPlatform），model-hub 只是身份提供方，
 * 所以这里不复用 SupportedPlatform：那会让能力画像的 primaryPlatform 也接受 model-hub，
 * 而代码托管并不存在这个平台。
 */
import { z } from 'zod';

export const AuthPlatformSchema = z.enum(['github', 'gitee', 'model-hub']);
export type AuthPlatform = z.infer<typeof AuthPlatformSchema>;

/** 运行期枚举，供需要遍历或在边界校验的调用方使用。 */
export const AUTH_PLATFORMS = AuthPlatformSchema.options;

/** 窄化任意字符串：未知值回退 github（与 accounts 表 platform 列的历史默认一致）。 */
export function toAuthPlatform(raw: string): AuthPlatform {
  return raw === 'gitee' || raw === 'model-hub' ? raw : 'github';
}
