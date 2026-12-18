import mcData from 'minecraft-data'
const d = mcData('1.20.4')
const pc = d.protocol.play.toClient
for (const k of ['packet_map_chunk', 'packet_update_light', 'packet_update_view_position', 'packet_login', 'packet_player_info', 'packet_player_info_update', 'packet_named_entity_spawn', 'packet_spawn_entity']) {
  if (pc.types[k]) console.log('==', k, JSON.stringify(pc.types[k]).slice(0, 1800))
}
const t2s = d.protocol.play.toServer
for (const k of ['packet_position_look', 'packet_block_place', 'packet_block_dig', 'packet_arm_animation', 'packet_settings', 'packet_chat_message']) {
  if (t2s.types[k]) console.log('>>', k, JSON.stringify(t2s.types[k]).slice(0, 900))
}
