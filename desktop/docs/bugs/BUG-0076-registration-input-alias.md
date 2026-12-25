# BUG 0076 注册业务错误显示为平台状态异常

2026-11-08 13:45，PM-20261106-002，Codex，P1，fixed、待新包提示验收。用户在对外安装版注册时看到“账号请求未完成，请检查平台状态后重试”，提供了注册页面截图。用户随后确认另一个新账号注册成功，本缺陷限定为拒绝反馈含义不准确。

## 观察与复现

只读核对截图邮箱在远端已经存在，验证码元数据有一次尝试，检查时尚在有效期内。没有读取密码或验证码，没有向该账号提交新注册或修改密码。个人地址不入项目记录。

当前平台public-server把ACCOUNT_EXISTS合并成INPUT_INVALID，并保留HTTP409。桌面checked_reply认识ACCOUNT_EXISTS，遇到INPUT_INVALID却回退为通用账号服务错误。该跨端别名可导致重复注册被显示成平台状态异常。

在现有DesktopAccount.register与Gateway共同边界增加精确409／INPUT_INVALID样例，复用真实响应结构及公开注册入口。修复前预期返回可操作的重复注册提示，实际回退为account_service_error，红例归 `artifacts/registration-20261108`。

## 范围

按注册路径和HTTP409解释当前旧合同别名，继续支持原ACCOUNT_EXISTS。普通INPUT_INVALID显示输入校验提示，未知服务错误保持原保护。服务器原合同、账号、密码、权限和登录状态沿现有实现。

最终验证及交付归[注册WORK](../worklog/WORK-20261108-registration-feedback.md)，与对外数据入口收敛汇入最终修复包。

3项新增定义及正常成功、原错误码兼容通过，457核心、99原生最终复跑、42Node和Clippy通过。原生进程首轮超时与同字节复跑分开记录，见[VER-0073](../verification/VER-0073-registration-feedback.md)。
