export const WEIXIN_ITEM_TYPE = {
  TEXT: 1,
  IMAGE: 2,
  VOICE: 3,
  FILE: 4,
  VIDEO: 5,
  TOOL_CALL_START: 11,
  TOOL_CALL_RESULT: 12
} as const

export const WEIXIN_MESSAGE_TYPE = {
  USER: 1,
  BOT: 2
} as const

export const WEIXIN_MESSAGE_STATE = {
  NEW: 0,
  GENERATING: 1,
  FINISH: 2
} as const

export const WEIXIN_TYPING_STATUS = {
  TYPING: 1,
  CANCEL: 2
} as const

export const WEIXIN_STALE_TOKEN_ERRCODE = -14
export const WEIXIN_CONTEXT_EXPIRED_ERRCODE = -2

export interface WeixinBaseInfo {
  readonly channel_version: string
  readonly bot_agent: string
}

export interface WeixinMedia {
  readonly encrypt_query_param?: string
  readonly aes_key?: string
  readonly encrypt_type?: number
  readonly full_url?: string
}

export interface WeixinTextItem {
  readonly text?: string
}

export interface WeixinImageItem {
  readonly media?: WeixinMedia
  readonly aeskey?: string
  readonly mid_size?: number
  readonly thumb_media?: WeixinMedia
}

export interface WeixinVoiceItem {
  readonly media?: WeixinMedia
  readonly text?: string
  readonly playtime?: number
}

export interface WeixinFileItem {
  readonly media?: WeixinMedia
  readonly file_name?: string
  readonly len?: string
}

export interface WeixinVideoItem {
  readonly media?: WeixinMedia
  readonly video_size?: number
}

export interface WeixinRefMessage {
  readonly svr_id?: string
  readonly title?: string
  readonly message_item?: WeixinMessageItem
}

export interface WeixinMessageItem {
  readonly type: number
  readonly text_item?: WeixinTextItem
  readonly image_item?: WeixinImageItem
  readonly voice_item?: WeixinVoiceItem
  readonly file_item?: WeixinFileItem
  readonly video_item?: WeixinVideoItem
  readonly ref_msg?: WeixinRefMessage
}

export interface WeixinMessage {
  readonly message_id?: string
  readonly msg_id?: string
  readonly from_user_id?: string
  readonly to_user_id?: string
  readonly client_id?: string
  readonly create_time_ms?: number
  readonly message_type?: number
  readonly message_state?: number
  readonly context_token?: string
  readonly item_list?: readonly WeixinMessageItem[]
}

export interface WeixinGetUpdatesResponse {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly msgs?: readonly WeixinMessage[]
  readonly get_updates_buf?: string
  readonly longpolling_timeout_ms?: number
}

export interface WeixinQrCodeResponse {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly qrcode?: string
  readonly qrcode_img_content?: string
}

export interface WeixinQrStatusResponse {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly status?: string
  readonly redirect_host?: string
  readonly bot_token?: string
  readonly ilink_bot_id?: string
  readonly ilink_user_id?: string
  readonly baseurl?: string
}

export interface WeixinSendMessageRequest {
  readonly msg: {
    readonly from_user_id: string
    readonly to_user_id: string
    readonly client_id: string
    readonly message_type: number
    readonly message_state: number
    readonly context_token: string
    readonly run_id?: string
    readonly item_list: readonly [WeixinMessageItem]
  }
}

export interface WeixinSendMessageResponse {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly message_id?: string
  readonly msg_id?: string
}

export interface WeixinGetConfigResponse {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
  readonly typing_ticket?: string
}

export interface WeixinSimpleResponse {
  readonly ret?: number
  readonly errcode?: number
  readonly errmsg?: string
}

export interface WeixinConfirmedCredentials {
  readonly botToken: string
  readonly ilinkBotId: string
  readonly ownerUserId: string
  readonly baseUrl: string
}
