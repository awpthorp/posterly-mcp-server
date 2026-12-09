# Node.js 22 LTS on Alpine. Installs this repository and runs the stdio MCP server.
# POSTERLY_API_KEY and POSTERLY_TOOLSETS are read from the environment at start.
# Do not pass a real key as a build argument, and do not copy a .env file into the image.

FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node tool-registry.json tool-annotations.json ./

USER node

ENTRYPOINT ["node", "dist/index.js"]
