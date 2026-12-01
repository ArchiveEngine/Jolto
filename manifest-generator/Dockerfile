FROM alpine:3.20
RUN apk add --no-cache ffmpeg jq bash coreutils findutils gawk sqlite curl
COPY generate.sh /generate.sh
RUN chmod +x /generate.sh
ENTRYPOINT ["/generate.sh"]
