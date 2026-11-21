from django.contrib import admin
from django.urls import include, path

from notebook import security

admin.site.site_header = 'Lab notebook administration'
admin.site.site_title = 'Lab notebook'
# the admin site logs in through the notebook's own login page (limits on wrong tries, two-step codes)
admin.site.login = security.admin_login

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/', include('notebook.urls')),
]
# Uploaded files are only served through /api/datasets/<id>/download/ (which checks the project), never as /media/.