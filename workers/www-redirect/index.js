export default {
  fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    return Response.redirect(`${env.CANONICAL_ORIGIN}${pathname}${search}`, 301);
  },
};
