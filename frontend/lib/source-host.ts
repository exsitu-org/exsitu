/** The site a source link leads to. Permanent w3id.org/vhmml addresses open vhmml.org. */
export function sourceHost(link: string): string {
  const url = new URL(link, "https://exsitu.org")
  return url.hostname === "w3id.org" && url.pathname.startsWith("/vhmml/") ? "www.vhmml.org" : url.hostname
}
