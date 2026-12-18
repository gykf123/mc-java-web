// 生产入口：启动网关。配置只从环境变量读取（见 src/config.ts）。
import { startGateway } from './server.js'

startGateway()
