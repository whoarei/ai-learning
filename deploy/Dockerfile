FROM node:24-alpine AS admin
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/desktop/package.json ./apps/desktop/
COPY apps/admin/package.json ./apps/admin/
COPY packages/course/package.json ./packages/course/
RUN npm ci --no-audit --no-fund --fetch-retries=2
COPY apps/admin ./apps/admin
COPY packages/course ./packages/course
COPY design/mark.svg ./design/
COPY courses/javascript-seven.json ./courses/
RUN npm run build:admin

FROM golang:1.26-alpine AS server
WORKDIR /src/apps/server
ENV CGO_ENABLED=0
COPY schemas /src/schemas
COPY apps/server/go.mod apps/server/go.sum ./
ARG GOPROXY=https://proxy.golang.org,direct
RUN go mod download
COPY apps/server/ .
COPY --from=admin /src/apps/server/internal/webui/static/dist ./internal/webui/static/dist
RUN go build -p 4 -mod=readonly -trimpath -tags nomsgpack -ldflags="-s -w" -o /out/learning-hub ./cmd/learning-hub

FROM admin AS notices
COPY scripts/notices.mjs ./scripts/
ENV PATH=/usr/local/go/bin:${PATH} GOPATH=/go GOPROXY=off
RUN --mount=from=server,source=/usr/local/go,target=/usr/local/go \
    --mount=from=server,source=/go/pkg/mod,target=/go/pkg/mod \
    --mount=from=server,source=/src/apps/server,target=/src/apps/server \
    --mount=from=server,source=/src/schemas,target=/src/schemas \
    node --input-type=module -e "import { buildNotices } from './scripts/notices.mjs'; process.stdout.write(buildNotices('linux'))" > /notices.txt

FROM alpine:3.23
RUN addgroup -S -g 10242 learning && adduser -u 10242 -S -D -H -G learning learning && mkdir /data && chown learning:learning /data
COPY --from=server /out/learning-hub /usr/local/bin/learning-hub
COPY --from=notices /notices.txt /usr/share/doc/learning-hub/THIRD-PARTY-NOTICES.txt
USER 10242:10242
ENV LEARNING_HUB_ADDR=0.0.0.0:8787 LEARNING_HUB_DATA=/data
EXPOSE 8787
HEALTHCHECK --interval=25s --timeout=3s --start-period=4s --retries=3 CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/learning-hub"]
