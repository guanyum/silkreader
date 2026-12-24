"""Read only YouTube's Atom entry links. One bounded public request per channel."""
import json
import re
import sys
from urllib.request import urlopen
from xml.etree import ElementTree

ATOM = "{http://www.w3.org/2005/Atom}"
YT = "{http://www.youtube.com/xml/schemas/2015}"
LIMIT = 2 * 1024 * 1024


def video_formats(xml, channel):
    if len(xml) > LIMIT or b"<!DOCTYPE" in xml:
        raise ValueError("invalid channel feed")
    root = ElementTree.fromstring(xml)
    if root.tag != ATOM + "feed" or root.findtext(YT + "channelId") not in (channel, channel[2:]):
        raise ValueError("unexpected channel feed")
    formats = {}
    for entry in root.findall(ATOM + "entry"):
        video = entry.findtext(YT + "videoId", "")
        if entry.findtext(YT + "channelId") != channel or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video):
            continue
        for link in entry.findall(ATOM + "link"):
            if link.get("rel") != "alternate":
                continue
            href = link.get("href")
            if href == "https://www.youtube.com/shorts/" + video:
                formats[video] = "short"
            elif href == "https://www.youtube.com/watch?v=" + video:
                formats[video] = "video"
    return formats


if __name__ == "__main__":
    channel = sys.argv[1]
    if not re.fullmatch(r"UC[A-Za-z0-9_-]{22}", channel):
        sys.exit(2)
    with urlopen("https://www.youtube.com/feeds/videos.xml?channel_id=" + channel, timeout=4) as feed:
        print(json.dumps(video_formats(feed.read(LIMIT + 1), channel)))
