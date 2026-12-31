import scanner from '../agent-readiness/worker';

// Keep product navigation on the hosted scanner, separate from the
// portable reports, downloads and API responses.
export default {
  async fetch(request: Request, env: Parameters<typeof scanner.fetch>[1]) {
    const response = await scanner.fetch(request, env);
    if (!response.headers.get('Content-Type')?.startsWith('text/html'))
      return response;
    return new HTMLRewriter()
      .on('footer.public-footer', {
        element(footer) {
          footer.prepend(
            '<a href="https://domains.domains/#mobile">Get the mobile app</a> · ',
            { html: true },
          );
        },
      })
      .transform(response);
  },
};
