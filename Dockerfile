# One image. One process. The API serves the built front end from the same
# origin, so there is nothing to keep in step between two deploys.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci
COPY apps/web ./apps/web
RUN npm run build -w @avm/web

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY scripts ./scripts

# The release is stamped into every register row, so it is not optional.
ARG RELEASE=dev
ARG COMMIT=unknown
ENV RELEASE=${RELEASE} COMMIT=${COMMIT}

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Through a start script, so the sample data can be loaded into the hosted
# database by setting SEED_DEMO in the host's environment. Without it this
# behaves exactly as before: it starts the server.
CMD ["sh", "scripts/start.sh"]
