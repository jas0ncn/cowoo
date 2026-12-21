import { describe, expect, it } from 'vitest'
import { parseWeixinApiJson, quoteWeixinUint64Ids } from './weixin-json-parser.js'

describe('weixin-json-parser', () => {
  it('quotes bare uint64 message_id, msg_id, and svr_id losslessly above MAX_SAFE_INTEGER', () => {
    const raw = `{"ret":0,"msgs":[{"message_id":9007199254740993123,"msg_id":18446744073709551615,"item_list":[{"type":1,"ref_msg":{"svr_id": 9223372036854775807}}]}]}`
    const parsed = parseWeixinApiJson<{
      ret: number
      msgs: Array<{
        message_id: string
        msg_id: string
        item_list: Array<{ ref_msg: { svr_id: string } }>
      }>
    }>(raw)

    expect(parsed.ret).toBe(0)
    expect(parsed.msgs[0]?.message_id).toBe('9007199254740993123')
    expect(parsed.msgs[0]?.msg_id).toBe('18446744073709551615')
    expect(parsed.msgs[0]?.item_list[0]?.ref_msg.svr_id).toBe('9223372036854775807')
  })

  it('does not corrupt string literals containing "message_id": 123 or escaped quotes', () => {
    const raw = `{"message_id":9007199254740995,"text":"Example: \\"message_id\\": 12345 and \\"svr_id\\": 999"}`
    const parsed = parseWeixinApiJson<{ message_id: string; text: string }>(raw)

    expect(parsed.message_id).toBe('9007199254740995')
    expect(parsed.text).toBe('Example: "message_id": 12345 and "svr_id": 999')
  })

  it('leaves already-quoted string IDs and unrelated numbers unchanged', () => {
    const raw = `{"message_id":"already_string","create_time_ms":1700000000000,"ret":0}`
    expect(quoteWeixinUint64Ids(raw)).toBe(raw)
    const parsed = parseWeixinApiJson<{
      message_id: string
      create_time_ms: number
      ret: number
    }>(raw)
    expect(parsed.message_id).toBe('already_string')
    expect(parsed.create_time_ms).toBe(1700000000000)
  })
})
