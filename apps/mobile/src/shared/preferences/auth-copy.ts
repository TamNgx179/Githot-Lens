const vi: Record<string, string> = {
  'Welcome back': 'Chào mừng trở lại',
  'Create your account': 'Tạo tài khoản',
  'Log in': 'Đăng nhập',
  'Sign up': 'Đăng ký',
  'Create account': 'Tạo tài khoản',
  Email: 'Email',
  Password: 'Mật khẩu',
  'Confirm password': 'Xác nhận mật khẩu',
  'Current password': 'Mật khẩu hiện tại',
  'New password': 'Mật khẩu mới',
  'Hide password': 'Ẩn mật khẩu',
  'Show password': 'Hiện mật khẩu',
  'Go back': 'Quay lại',
  '← Back': '← Quay lại',
  'Forgot your password?': 'Quên mật khẩu?',
  'Forgot password?': 'Quên mật khẩu?',
  'Enter your email to request a reset link.':
    'Nhập email để nhận liên kết đặt lại mật khẩu.',
  'Send reset link': 'Gửi liên kết',
  'A fresh start.': 'Khởi đầu mới.',
  'Choose a new password.': 'Chọn mật khẩu mới.',
  'Reset password': 'Đặt lại mật khẩu',
  'Or continue with': 'Hoặc tiếp tục với',
  "Don't have an account?": 'Chưa có tài khoản?',
  'Already have an account?': 'Đã có tài khoản?',
  'Check your inbox.': 'Kiểm tra hộp thư.',
  'Open the verification link in your email to continue.':
    'Mở liên kết xác nhận trong email để tiếp tục.',
  'Resend email': 'Gửi lại email',
  'Verify email': 'Xác nhận email',
  'Your account.': 'Tài khoản của bạn.',
  'Manage your identity and signed-in devices.':
    'Quản lý tài khoản và các thiết bị đăng nhập.',
  'Change your password.': 'Đổi mật khẩu.',
  'You will need to sign in again on all devices.':
    'Bạn cần đăng nhập lại trên mọi thiết bị.',
  'Save password': 'Lưu mật khẩu',
  'Delete your account?': 'Xóa tài khoản?',
  'Delete your current account data. This cannot be undone.':
    'Xóa dữ liệu tài khoản. Không thể hoàn tác.',
  'Delete account': 'Xóa tài khoản',
  'Enter a valid email address.': 'Nhập email hợp lệ.',
  'Enter your password.': 'Nhập mật khẩu.',
  'Enter your email address.': 'Nhập địa chỉ email.',
  'Confirm your password.': 'Nhập lại mật khẩu.',
  'Enter your current password.': 'Nhập mật khẩu hiện tại.',
  'Enter your password': 'Nhập mật khẩu của bạn',
  'At least 8 characters': 'Tối thiểu 8 ký tự',
  'Re-enter your password': 'Nhập lại mật khẩu của bạn',
  'Enter your current password': 'Nhập mật khẩu hiện tại',
  Back: 'Quay lại',
  'Use at least 8 characters.': 'Mật khẩu tối thiểu 8 ký tự.',
  'Password is too long.': 'Mật khẩu quá dài.',
  'Your passwords do not match.': 'Mật khẩu xác nhận không khớp.',
  'Check your email and password.': 'Kiểm tra email và mật khẩu.',
  'This email already has an account. Log in or reset your password.':
    'Email đã có tài khoản. Hãy đăng nhập hoặc đặt lại mật khẩu.',
  'Unable to connect. Check your connection and try again; your request has not been confirmed.':
    'Không kết nối được. Kiểm tra mạng và thử lại; yêu cầu chưa được xác nhận.',
  'Unable to complete this request. Please try again.':
    'Không hoàn tất được yêu cầu. Hãy thử lại.',
  'Too many requests. Please try again later.':
    'Quá nhiều yêu cầu. Hãy thử lại sau.',
  'Your current password is incorrect.': 'Mật khẩu hiện tại không đúng.',
  'Your session has expired. Please sign in again.':
    'Phiên đã hết hạn. Hãy đăng nhập lại.',
  'This link is invalid, expired or already used. Request a new email.':
    'Liên kết không hợp lệ, hết hạn hoặc đã dùng. Hãy yêu cầu email mới.',
  'If eligible, you will receive a reset email. Check spam or try again later.':
    'Nếu tài khoản hợp lệ, bạn sẽ nhận email đặt lại mật khẩu. Kiểm tra thư rác hoặc thử lại sau.',
  'Password updated. Please sign in again.':
    'Đã đổi mật khẩu. Hãy đăng nhập lại.',
  'Open the reset link from your email first.':
    'Hãy mở liên kết đặt lại mật khẩu từ email trước.',
  'Restoring your session…': 'Đang khôi phục phiên…',
  'Retry session restore': 'Thử khôi phục lại',
  'Clear local session': 'Xóa phiên trên máy',
  'Unable to restore your session. Check your connection and try again.':
    'Không thể khôi phục phiên. Kiểm tra mạng và thử lại.',
  'Secure storage is unavailable. Unlock your device and try again.':
    'Kho bảo mật không khả dụng. Mở khóa thiết bị và thử lại.',
  'Continue with Google': 'Tiếp tục với Google',
  'Sign out': 'Đăng xuất',
  'Sign out on all devices': 'Đăng xuất mọi thiết bị',
  'Create password': 'Tạo mật khẩu',
  'Link Google account': 'Liên kết Google',
  'Change password': 'Đổi mật khẩu',
  'Verify again with Google': 'Xác nhận lại bằng Google',
  'Enter your current password or verify with Google.':
    'Nhập mật khẩu hiện tại hoặc xác nhận bằng Google.',
  'Google sign-in was cancelled.': 'Đã hủy đăng nhập Google.',
  'Unable to connect to Google. Start again.':
    'Không kết nối được Google. Hãy thử lại.',
};
export function translateAuth(copy: string, language: 'en' | 'vi') {
  return language === 'vi' ? vi[copy] || copy : copy;
}
