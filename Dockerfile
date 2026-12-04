FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build \
 && mkdir -p /widget/app/assets \
 && cp dist/index.html /widget/app/widget.html \
 && cp dist/zoho-frame.js /widget/app/zoho-frame.js \
 && cp dist/favicon.svg /widget/app/favicon.svg \
 && cp dist/assets/* /widget/app/assets/ \
 && cp site/app/summary.json site/app/lists.json /widget/app/ \
 && test -s /widget/app/summary.json \
 && test -s /widget/app/lists.json

FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /widget/ /usr/share/nginx/html/
EXPOSE 8080
HEALTHCHECK CMD wget -q -O - http://127.0.0.1:8080/healthz || exit 1
