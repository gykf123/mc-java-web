import minecraftData from 'minecraft-data'
const mcd = minecraftData('1.20.4')
const play = mcd.protocol.play.toServer.types.packet[1][0].type[1].mappings
console.log('toServer:', Object.values(play).filter((n) => /position|chat|block|keep|settings|arm/i.test(String(n))).join(' '))
const cl = mcd.protocol.play.toClient.types.packet[1][0].type[1].mappings
console.log('toClient:', Object.values(cl).filter((n) => /chunk|position|chat|block|login|player_info|entity|spawn|health|game_state|disconnect|respawn|unload/i.test(String(n))).join(' '))
