FROM node:22-alpine AS dependencies
WORKDIR /workspace
ENV DATABASE_URL=postgresql://worksphere:worksphere@localhost:5432/worksphere
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

FROM dependencies AS build
COPY apps/api apps/api
RUN npm --workspace @worksphere/api run db:generate
RUN npm --workspace @worksphere/api run build

USER node

FROM build AS production-dependencies
USER root
RUN npm prune --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /workspace
COPY --from=production-dependencies /workspace/package.json ./package.json
COPY --from=production-dependencies /workspace/node_modules ./node_modules
COPY --from=production-dependencies /workspace/apps/api/package.json apps/api/package.json
COPY --from=production-dependencies /workspace/apps/web/package.json apps/web/package.json
COPY --from=production-dependencies /workspace/apps/api/dist apps/api/dist
COPY --from=production-dependencies /workspace/apps/api/prisma apps/api/prisma
USER node
EXPOSE 4000
CMD ["sh", "-c", "npm --workspace @worksphere/api run db:migrate && npm --workspace @worksphere/api run start"]
