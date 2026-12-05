// The CloudKit container and its web API token (WEB_PLAN.md, Decision 1). The token is public by
// design: it names the container and is limited to allowed origins; a person's data needs their
// own sign-in.
export const container = 'iCloud.dev.ozbe.VanillaExtract';
export const apiToken = '6ca0979246447dee916ae1019422f8eab33756a9390be4504b9758f1a15ca7ea';
export const environment = 'production';
// Development's own token, for `?env=development` (Xcode builds' data); allowed on localhost and the site.
export const developmentAPIToken = '2a6f9072c547bb08733021cfb84c7268d9fdd240bc72c268e752e6676f3388c9';
