use super::{Credentials, Identity, Release, valid_id};
use crate::error::*;
use reqwest::{
    Method, Url,
    blocking::{Client, Response},
};
use serde::de::DeserializeOwned;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::time::Duration;

const MAX: usize = 16 << 20;
pub(super) fn url(raw: &str) -> Result<String> {
    let u = Url::parse(raw.trim()).map_err(|_| invalid("请输入含协议的服务地址。"))?;
    if !u.has_host()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.fragment().is_some()
        || u.query().is_some()
    {
        return Err(invalid("地址不允许包含账号、密码、查询参数或片段。"));
    }
    let loopback = match u.host_str() {
        Some("localhost" | "[::1]") => true,
        Some(s) => s
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback()),
        _ => false,
    };
    if u.scheme() != "https" && !(u.scheme() == "http" && loopback) {
        return Err(invalid(
            "跨设备请使用 HTTPS 地址。只有本机回环地址支持 HTTP。",
        ));
    }
    Ok(u.as_str().trim_end_matches('/').to_owned())
}

pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn offline() -> Error {
    error(
        "HUB_OFFLINE",
        "无法连接课程中心，请检查地址、网络与 HTTPS 证书。本地课程仍可使用。",
    )
}
pub(super) fn damaged() -> Error {
    error(
        "HUB_INTEGRITY",
        "课程内容、编号或版本校验失败，本地数据未更改。",
    )
}
pub(super) fn protocol() -> Error {
    error("HUB_RESPONSE", "课程中心返回了无法识别的数据。")
}
fn read(resp: Response, limit: usize) -> Result<Vec<u8>> {
    if resp
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err(damaged());
    }
    let mut buf = Vec::new();
    resp.take(limit as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|_| offline())?;
    if buf.len() > limit {
        return Err(damaged());
    }
    Ok(buf)
}
pub(super) struct Api<'a> {
    client: Client,
    address: &'a str,
    token: &'a str,
    pinned: Option<&'a str>,
}
impl<'a> Api<'a> {
    pub(super) fn new(address: &'a str, token: &'a str, pinned: Option<&'a str>) -> Result<Self> {
        if url(address)? != address {
            return Err(invalid("服务地址需要重新配置。"));
        }
        if !token.starts_with("lh_")
            || token.len() > 128
            || !token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
        {
            return Err(invalid("请填写管理后台为客户端生成的 lh_ 访问密钥。"));
        }
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(40))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("LearningStudio/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|_| offline())?;
        Ok(Self {
            client,
            address,
            token,
            pinned,
        })
    }
    pub(super) fn for_credential(c: &'a Credentials) -> Result<Self> {
        Self::new(&c.url, &c.token, Some(&c.identity.hub_id))
    }
    fn call(&self, path: &str, body: Option<&Value>) -> Result<Response> {
        let endpoint = format!("{}/api/v1/{path}", self.address);
        let mut req = self
            .client
            .request(
                if body.is_some() {
                    Method::PUT
                } else {
                    Method::GET
                },
                endpoint,
            )
            .bearer_auth(self.token)
            .header("Accept", "application/json");
        if let Some(data) = body {
            let encoded = serde_json::to_vec(data)?;
            if encoded.len() > MAX + 128 * 1024 {
                return Err(invalid("上传内容超过 16 MiB。"));
            }
            req = req.header("Content-Type", "application/json").body(encoded);
        }
        let res = req.send().map_err(|_| offline())?;
        let status = res.status();
        if !status.is_success() {
            let code = match status.as_u16() {
                401 => {
                    return Err(error(
                        "HUB_UNAUTHORIZED",
                        "密钥无效或已撤销，请重新连接课程中心。",
                    ));
                }
                403 => {
                    return Err(error(
                        "HUB_FORBIDDEN",
                        "当前密钥无此权限，仅发布者本人或管理员可上传更新。",
                    ));
                }
                404 => return Err(error("HUB_NOT_FOUND", "未找到课程或版本，可能已被下架。")),
                409 => "HUB_CONFLICT",
                413 => "HUB_TOO_LARGE",
                400 | 422 => "HUB_INVALID",
                503 => "HUB_UNAVAILABLE",
                _ => {
                    return Err(error(
                        "HUB_HTTP",
                        format!("服务返回 HTTP {}，请检查服务地址和代理。", status.as_u16()),
                    ));
                }
            };
            let buf = read(res, 16 * 1024)?;
            let desc = serde_json::from_slice::<Value>(&buf)
                .ok()
                .and_then(|v| {
                    v["message"]
                        .as_str()
                        .map(|s| s.chars().take(256).collect::<String>())
                })
                .unwrap_or_else(|| format!("请求未完成，HTTP {}。", status.as_u16()));
            return Err(error(code, desc.replace(self.token, "[已隐藏]")));
        }
        if let Some(id) = self.pinned
            && res.headers().get("x-hub-id").and_then(|h| h.to_str().ok()) != Some(id)
        {
            return Err(error(
                "HUB_CHANGED",
                "服务实例已改变，请核对地址并重新连接。",
            ));
        }
        if !res
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .is_some_and(|x| x.starts_with("application/json"))
        {
            return Err(protocol());
        }
        Ok(res)
    }
    pub(super) fn identify(&self) -> Result<Identity> {
        let res = self.call("me", None)?;
        let label = res
            .headers()
            .get("x-hub-id")
            .and_then(|s| s.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        let me: Identity = serde_json::from_slice(&read(res, 8192)?).map_err(|_| protocol())?;
        if !valid_id(&me.hub_id)
            || me.hub_id != label
            || !matches!(me.role.as_str(), "publisher" | "reader")
        {
            return Err(protocol());
        }
        Ok(me)
    }
    pub(super) fn fetch<T: DeserializeOwned>(&self, path: &str, body: Option<&Value>) -> Result<T> {
        let res = self.call(path, body)?;
        serde_json::from_slice(&read(res, 8 << 20)?).map_err(|_| protocol())
    }
    pub(super) fn package(&self, r: &Release) -> Result<studio_course::CoursePack> {
        let bytes = read(
            self.call(
                &format!("courses/{}/versions/{}/download", r.course_id, r.version),
                None,
            )?,
            MAX,
        )?;
        if bytes.len() != r.bytes || digest(&bytes) != r.sha256 {
            return Err(damaged());
        }
        let pack: studio_course::CoursePack =
            serde_json::from_slice(&bytes).map_err(|_| damaged())?;
        pack.validate()?;
        if pack.lessons.len() != r.lesson_keys.len()
            || pack.title != r.title
            || pack
                .lessons
                .iter()
                .map(|l| &l.title)
                .ne(r.lesson_titles.iter())
        {
            return Err(damaged());
        }
        Ok(pack)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protect_remote_transport() {
        for raw in [
            "http://127.0.0.1:8787/",
            "http://[::1]:8787",
            "https://example.org/hub/",
        ] {
            assert!(url(raw).is_ok(), "{raw}")
        }
        for raw in [
            "ftp://example.org",
            "http://192.168.1.1",
            "http://localhost.invalid",
            "https://user:pass@example.org",
            "https://example.org?token=hey",
            "file:///C:/bad",
        ] {
            assert!(url(raw).is_err(), "{raw}")
        }
    }
}
