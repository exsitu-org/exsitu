import { Fragment } from "react"
import { makerHref, makerNames } from "@/lib/maker-names"

/** The maker row: each name leads to what else in the index names them. A full load, as for a typed search. */
export function MakerLinks({ maker, locale }: { maker: string; locale: string }) {
  return <>{makerNames(maker).map((m, i) => (
    <Fragment key={i}>{i > 0 && "; "}{m.before}<a href={makerHref(m.name, locale)} className="fd-lk">{m.name}</a>{m.after}</Fragment>
  ))}</>
}
