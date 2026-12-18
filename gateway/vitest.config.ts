import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // 集成测试会真实绑定端口，串行执行避免端口竞争
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
})
