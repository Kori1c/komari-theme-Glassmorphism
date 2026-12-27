<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { CardX } from '@/components/ui/card-x'

const route = useRoute()
const router = useRouter()

function goBack(): void {
  if (window.history.length > 1)
    router.back()
  else
    void router.push('/')
}
</script>

<template>
  <section class="flex min-h-[calc(100vh-12rem)] items-center justify-center px-4 py-12">
    <CardX class="w-full max-w-md border-none bg-background/60 text-center">
      <div class="flex flex-col items-center gap-4 py-6">
        <div class="flex size-16 items-center justify-center rounded-2xl bg-background/70 text-muted-foreground shadow-sm">
          <Icon icon="tabler:compass-off" :width="32" :height="32" />
        </div>
        <div class="space-y-1.5">
          <div class="text-5xl font-bold tracking-tight tabular-nums text-foreground">
            404
          </div>
          <h1 class="text-xl font-semibold text-foreground">
            页面不存在
          </h1>
          <p class="break-all text-sm text-muted-foreground">
            未找到路径 <code class="rounded bg-background/70 px-1.5 py-0.5 font-mono text-xs text-foreground">{{ route.fullPath }}</code>
          </p>
        </div>
        <div class="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Button as-child>
            <RouterLink to="/">
              <Icon icon="tabler:home" :width="16" :height="16" />
              返回首页
            </RouterLink>
          </Button>
          <Button variant="outline" class="bg-background/60" @click="goBack">
            <Icon icon="tabler:arrow-left" :width="16" :height="16" />
            返回上一页
          </Button>
        </div>
      </div>
    </CardX>
  </section>
</template>
