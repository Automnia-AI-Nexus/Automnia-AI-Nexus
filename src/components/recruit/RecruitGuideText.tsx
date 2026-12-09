import { useStreamedReplyText } from '../monitor/chatTextMotion'

/** A short visual introduction; the complete guidance is immediately accessible. */
export function RecruitGuideText({ text }: { text: string }) {
  const visible = useStreamedReplyText(text, true)
  return <>
    <span className="sr-only">{text}</span>
    <span aria-hidden="true">{visible}<span className="dui-recruit-guide-caret" data-typing={visible !== text} /></span>
  </>
}
