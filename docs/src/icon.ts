import { defineRouteMiddleware } from "@astrojs/starlight/route-data"
import icon from "../../public/favicon.svg?raw"

// the app's own icon, inside the page so that it is not one more request
export const onRequest = defineRouteMiddleware(({ locals }) => {
  for (const { tag, attrs } of locals.starlightRoute.head)
    if (tag === "link" && attrs?.rel === "shortcut icon")
      attrs.href = `data:image/svg+xml,${encodeURIComponent(icon)}`
})
