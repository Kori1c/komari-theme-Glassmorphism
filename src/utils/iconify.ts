import { addCollection } from '@iconify/vue'
import { iconifyCollections } from 'virtual:iconify-bundle'

let initialized = false

/**
 * 注册构建时按需提取的本地 Iconify 图标集合，
 * 避免运行期请求 api.iconify.design，保证离线/内网/严格 CSP 环境可用。
 */
export async function setupIconify(): Promise<void> {
  if (initialized)
    return
  initialized = true

  for (const collection of iconifyCollections)
    addCollection(collection)
}
